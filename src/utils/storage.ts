import { auth, db } from './firebase';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, getDoc, setDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { ALL_ACHIEVEMENTS, checkAchievements } from './achievements';
import { getTodayDateStr, getYesterdayDateStr, normalizePlacement } from './draft';
import type { GameMode, MatchSpeed, Tactic, TournamentResult } from '../types';

const VALID_ACHIEVEMENT_IDS = new Set(ALL_ACHIEVEMENTS.map((a) => a.id));
const CLOUD_SYNC_DEBOUNCE_MS = 2500;

export interface DailyRecord {
  date: string;
  placement: string;
  taskCompleted: boolean;
  themeTitle?: string;
  avgRating?: number;
  moneySaved?: number;
}

export interface Friend {
  uid: string;
  nickname: string;
}

export interface UserProfile {
  nickname: string;
  email: string;
  matchesPlayed: number;
  wins: number;
  dailyCompleted: number;
  memoryWins: number;
  dailyWins: number;
  duelWins: number;
  bestDuelStreak: number;
  wonDuelGoldTag: boolean;
  favoritePlayers: Record<string, number>;
  pinnedAchievements: string[];
  unlockedAchievements: string[];
  unlockedTeamTags: string[];
  equippedTeamTag: string | null;
  dailyHistory: DailyRecord[];
  friends: Friend[];
  bestAvgRating: number;
  lowestWinAvgRating: number;
  maxDailyWinSaved: number;
  wonTactics: Tactic[];
  wonUpperRun: boolean;
  wonLowerRun: boolean;
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let flushListenersAttached = false;

function createEmptyProfile(email = '', nickname = ''): UserProfile {
  return {
    nickname,
    email,
    matchesPlayed: 0,
    wins: 0,
    dailyCompleted: 0,
    memoryWins: 0,
    dailyWins: 0,
    duelWins: 0,
    bestDuelStreak: 0,
    wonDuelGoldTag: false,
    favoritePlayers: {},
    pinnedAchievements: [],
    unlockedAchievements: [],
    unlockedTeamTags: [],
    equippedTeamTag: null,
    dailyHistory: [],
    friends: [],
    bestAvgRating: 0,
    lowestWinAvgRating: 0,
    maxDailyWinSaved: 0,
    wonTactics: [],
    wonUpperRun: false,
    wonLowerRun: false,
  };
}

function sanitizeAchievementIds(ids: string[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  return Array.from(new Set(ids.filter((id) => VALID_ACHIEVEMENT_IDS.has(id))));
}

function sanitizeTeamTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

function hydrateProfile(raw: Partial<UserProfile>): UserProfile {
  const base = {
    ...createEmptyProfile(),
    ...raw,
    dailyHistory: raw.dailyHistory ?? [],
    friends: raw.friends ?? [],
    favoritePlayers: raw.favoritePlayers ?? {},
    wonTactics: raw.wonTactics ?? [],
  };

  const cleanUnlocked = sanitizeAchievementIds(raw.unlockedAchievements);
  const unlockedSet = new Set(cleanUnlocked);
  const cleanPinned = sanitizeAchievementIds(raw.pinnedAchievements)
    .filter((id) => unlockedSet.has(id))
    .slice(0, 3);

  const cleanTags = sanitizeTeamTags(raw.unlockedTeamTags);
  const rawEquipped = typeof raw.equippedTeamTag === 'string' ? raw.equippedTeamTag.trim() : '';
  const matchedEquipped =
    rawEquipped && cleanTags.some((t) => t.toLowerCase() === rawEquipped.toLowerCase())
      ? cleanTags.find((t) => t.toLowerCase() === rawEquipped.toLowerCase()) ?? null
      : null;

  return {
    ...base,
    unlockedAchievements: cleanUnlocked,
    pinnedAchievements: cleanPinned,
    unlockedTeamTags: cleanTags,
    equippedTeamTag: matchedEquipped,
  };
}

function hasMeaningfulProgress(p: UserProfile): boolean {
  return Boolean(
    p.nickname ||
      p.matchesPlayed > 0 ||
      p.wins > 0 ||
      p.dailyCompleted > 0 ||
      (p.duelWins || 0) > 0 ||
      (p.bestDuelStreak || 0) > 0 ||
      p.wonDuelGoldTag ||
      p.unlockedAchievements.length > 0 ||
      p.unlockedTeamTags.length > 0 ||
      p.dailyHistory.length > 0 ||
      Object.keys(p.favoritePlayers || {}).length > 0
  );
}

function mergeProfiles(cloud: UserProfile, local: UserProfile, fallbackEmail: string): UserProfile {
  if (!hasMeaningfulProgress(cloud) && hasMeaningfulProgress(local)) {
    return hydrateProfile({
      ...local,
      email: local.email || fallbackEmail,
    });
  }

  const mergedFavs: Record<string, number> = { ...(cloud.favoritePlayers || {}) };
  for (const [playerId, count] of Object.entries(local.favoritePlayers || {})) {
    mergedFavs[playerId] = Math.max(mergedFavs[playerId] || 0, count);
  }

  const historyByDate = new Map<string, DailyRecord>();
  for (const rec of local.dailyHistory || []) historyByDate.set(rec.date, rec);
  for (const rec of cloud.dailyHistory || []) historyByDate.set(rec.date, rec);

  const friendsByUid = new Map<string, Friend>();
  for (const fr of local.friends || []) friendsByUid.set(fr.uid, fr);
  for (const fr of cloud.friends || []) friendsByUid.set(fr.uid, fr);

  const unlocked = Array.from(
    new Set([
      ...sanitizeAchievementIds(cloud.unlockedAchievements),
      ...sanitizeAchievementIds(local.unlockedAchievements),
    ])
  );

  const pinned = Array.from(
    new Set([
      ...sanitizeAchievementIds(cloud.pinnedAchievements),
      ...sanitizeAchievementIds(local.pinnedAchievements),
    ])
  )
    .filter((id) => unlocked.includes(id))
    .slice(0, 3);

  const mergedTags = sanitizeTeamTags([
    ...(cloud.unlockedTeamTags || []),
    ...(local.unlockedTeamTags || []),
  ]);

  const preferredEquipped = local.equippedTeamTag ?? cloud.equippedTeamTag ?? null;
  const equippedTag =
    preferredEquipped &&
    mergedTags.some((t) => t.toLowerCase() === preferredEquipped.toLowerCase())
      ? mergedTags.find((t) => t.toLowerCase() === preferredEquipped.toLowerCase()) ?? null
      : null;

  const wonTactics = Array.from(
    new Set<Tactic>([...(cloud.wonTactics || []), ...(local.wonTactics || [])])
  );

  const validLocalLow = (local.lowestWinAvgRating || 0) > 0 ? local.lowestWinAvgRating : Infinity;
  const validCloudLow = (cloud.lowestWinAvgRating || 0) > 0 ? cloud.lowestWinAvgRating : Infinity;
  const minLow = Math.min(validLocalLow, validCloudLow);

  return hydrateProfile({
    nickname: cloud.nickname || local.nickname || '',
    email: cloud.email || local.email || fallbackEmail,
    matchesPlayed: Math.max(cloud.matchesPlayed || 0, local.matchesPlayed || 0),
    wins: Math.max(cloud.wins || 0, local.wins || 0),
    dailyCompleted: Math.max(cloud.dailyCompleted || 0, local.dailyCompleted || 0),
    memoryWins: Math.max(cloud.memoryWins || 0, local.memoryWins || 0),
    dailyWins: Math.max(cloud.dailyWins || 0, local.dailyWins || 0),
    duelWins: Math.max(cloud.duelWins || 0, local.duelWins || 0),
    bestDuelStreak: Math.max(cloud.bestDuelStreak || 0, local.bestDuelStreak || 0),
    wonDuelGoldTag: Boolean(cloud.wonDuelGoldTag || local.wonDuelGoldTag),
    favoritePlayers: mergedFavs,
    pinnedAchievements: pinned,
    unlockedAchievements: unlocked,
    unlockedTeamTags: mergedTags,
    equippedTeamTag: equippedTag,
    dailyHistory: Array.from(historyByDate.values()).sort((a, b) => a.date.localeCompare(b.date)),
    friends: Array.from(friendsByUid.values()),
    bestAvgRating: Math.max(cloud.bestAvgRating || 0, local.bestAvgRating || 0),
    lowestWinAvgRating: Number.isFinite(minLow) ? minLow : 0,
    maxDailyWinSaved: Math.max(cloud.maxDailyWinSaved || 0, local.maxDailyWinSaved || 0),
    wonTactics,
    wonUpperRun: Boolean(cloud.wonUpperRun || local.wonUpperRun),
    wonLowerRun: Boolean(cloud.wonLowerRun || local.wonLowerRun),
  });
}

function writeLocalOnly(profile: UserProfile): UserProfile {
  const cleanProfile = hydrateProfile(profile);
  const newUnlocked = checkAchievements(cleanProfile);
  if (newUnlocked.length > cleanProfile.unlockedAchievements.length) {
    cleanProfile.unlockedAchievements = newUnlocked;
  }
  localStorage.setItem('lpl_profile', JSON.stringify(cleanProfile));
  return cleanProfile;
}

async function pushProfileToCloud(profile: UserProfile): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    await setDoc(doc(db, 'users', uid), profile, { merge: true });
  } catch (e) {
    console.error('Failed to sync profile with cloud:', e);
  }
}

function clearPendingSyncTimer(): void {
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
}

export const flushProfileSync = async (): Promise<void> => {
  clearPendingSyncTimer();
  const profile = getProfile();
  if (!hasMeaningfulProgress(profile)) return;
  await pushProfileToCloud(profile);
};

function scheduleCloudSync(delayMs = CLOUD_SYNC_DEBOUNCE_MS): void {
  if (!auth.currentUser) return;
  clearPendingSyncTimer();
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void flushProfileSync();
  }, delayMs);
}

function ensureFlushListeners(): void {
  if (flushListenersAttached || typeof window === 'undefined') return;
  flushListenersAttached = true;

  const handlePageHide = () => {
    if (syncTimer !== null) {
      void flushProfileSync();
    }
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden' && syncTimer !== null) {
      void flushProfileSync();
    }
  };

  window.addEventListener('pagehide', handlePageHide);
  document.addEventListener('visibilitychange', handleVisibilityChange);
}

ensureFlushListeners();

export const getProfile = (): UserProfile => {
  const data = localStorage.getItem('lpl_profile');
  if (!data) return createEmptyProfile();
  return hydrateProfile(JSON.parse(data));
};

export const saveProfile = async (
  profile: UserProfile,
  options?: { syncCloud?: boolean; immediate?: boolean }
): Promise<UserProfile> => {
  const savedLocal = writeLocalOnly(profile);
  const shouldSync = options?.syncCloud ?? true;

  if (!shouldSync || !auth.currentUser) {
    return savedLocal;
  }

  if (options?.immediate) {
    await flushProfileSync();
  } else {
    scheduleCloudSync();
  }

  return getProfile();
};

export const syncCloudProfileNow = async (): Promise<UserProfile> => {
  clearPendingSyncTimer();
  const localProfile = getProfile();
  const currentUser = auth.currentUser;
  if (!currentUser) return localProfile;

  let rawCloud: Partial<UserProfile> | null = null;
  try {
    const docSnap = await getDoc(doc(db, 'users', currentUser.uid));
    if (docSnap.exists()) {
      rawCloud = docSnap.data() as Partial<UserProfile>;
    } else if (currentUser.email) {
      const emailQuery = query(collection(db, 'users'), where('email', '==', currentUser.email));
      const emailSnap = await getDocs(emailQuery);
      if (!emailSnap.empty) {
        rawCloud = emailSnap.docs[0].data() as Partial<UserProfile>;
      }
    }
  } catch (e) {
    console.error('Failed to fetch cloud profile:', e);
  }

  const cloudHydrated = hydrateProfile(
    rawCloud ?? createEmptyProfile(currentUser.email || localProfile.email, '')
  );
  const resolved = writeLocalOnly(
    mergeProfiles(cloudHydrated, localProfile, currentUser.email || localProfile.email || '')
  );

  if (hasMeaningfulProgress(resolved)) {
    await pushProfileToCloud(resolved);
  }

  return resolved;
};

const isNicknameTaken = async (nickname: string) => {
  try {
    const q = query(collection(db, 'users'), where('nickname', '==', nickname));
    const snapshot = await getDocs(q);
    return !snapshot.empty;
  } catch {
    return false;
  }
};

export const registerUser = async (email: string, password: string, nickname: string) => {
  clearPendingSyncTimer();
  if (await isNicknameTaken(nickname)) {
    throw new Error('This nickname is already taken!');
  }

  const userCred = await createUserWithEmailAndPassword(auth, email, password);
  const localData = getProfile();
  const newProfile = writeLocalOnly({
    ...createEmptyProfile(email, nickname),
    matchesPlayed: localData.matchesPlayed,
    wins: localData.wins,
    dailyCompleted: localData.dailyCompleted,
    memoryWins: localData.memoryWins,
    dailyWins: localData.dailyWins,
    duelWins: localData.duelWins,
    bestDuelStreak: localData.bestDuelStreak,
    wonDuelGoldTag: localData.wonDuelGoldTag,
    favoritePlayers: localData.favoritePlayers,
    pinnedAchievements: localData.pinnedAchievements,
    unlockedAchievements: localData.unlockedAchievements,
    unlockedTeamTags: localData.unlockedTeamTags,
    equippedTeamTag: localData.equippedTeamTag,
    dailyHistory: localData.dailyHistory,
    friends: localData.friends,
    bestAvgRating: localData.bestAvgRating,
    lowestWinAvgRating: localData.lowestWinAvgRating,
    maxDailyWinSaved: localData.maxDailyWinSaved,
    wonTactics: localData.wonTactics,
    wonUpperRun: localData.wonUpperRun,
    wonLowerRun: localData.wonLowerRun,
  });

  await setDoc(doc(db, 'users', userCred.user.uid), newProfile);
  return newProfile;
};

export const loginUser = async (email: string, password: string) => {
  clearPendingSyncTimer();
  const localProfile = getProfile();
  const userCred = await signInWithEmailAndPassword(auth, email, password);

  let rawCloud: Partial<UserProfile> | null = null;
  try {
    const docSnap = await getDoc(doc(db, 'users', userCred.user.uid));
    if (docSnap.exists()) {
      rawCloud = docSnap.data() as Partial<UserProfile>;
    } else {
      const emailQuery = query(collection(db, 'users'), where('email', '==', email));
      const emailSnap = await getDocs(emailQuery);
      if (!emailSnap.empty) {
        rawCloud = emailSnap.docs[0].data() as Partial<UserProfile>;
      }
    }
  } catch (e) {
    console.error('Cloud read error during login:', e);
  }

  const cloudHydrated = hydrateProfile(rawCloud ?? createEmptyProfile(email, ''));
  const resolvedProfile = writeLocalOnly(mergeProfiles(cloudHydrated, localProfile, email));

  if (hasMeaningfulProgress(resolvedProfile)) {
    await pushProfileToCloud(resolvedProfile);
  }

  return resolvedProfile;
};

export const logoutUser = async () => {
  await flushProfileSync();
  await signOut(auth);
  localStorage.removeItem('lpl_profile');
};

export const trackDraft = (playerId: string) => {
  const profile = getProfile();
  profile.favoritePlayers[playerId] = (profile.favoritePlayers[playerId] || 0) + 1;
  writeLocalOnly(profile);
  scheduleCloudSync();
};

export const recordRosterDrafted = (avgRating: number) => {
  const profile = getProfile();
  if (avgRating > (profile.bestAvgRating || 0)) {
    profile.bestAvgRating = avgRating;
    writeLocalOnly(profile);
    scheduleCloudSync();
  }
};

export const recordDuelProgress = async (
  currentStreak: number,
  wonSeries: boolean,
  pulledGoldTag = false
): Promise<{ profile: UserProfile; newlyUnlockedIds: string[] }> => {
  const prevProfile = getProfile();
  const prevUnlocked = new Set(prevProfile.unlockedAchievements);

  const effectiveStreak = wonSeries ? Math.max(currentStreak, 7) : currentStreak;

  const updated = hydrateProfile({
    ...prevProfile,
    bestDuelStreak: Math.max(prevProfile.bestDuelStreak || 0, effectiveStreak),
    duelWins: (prevProfile.duelWins || 0) + (wonSeries ? 1 : 0),
    wonDuelGoldTag: Boolean(prevProfile.wonDuelGoldTag || (wonSeries && pulledGoldTag)),
  });

  const finalProfile = writeLocalOnly(updated);
  if (wonSeries || pulledGoldTag || finalProfile.unlockedAchievements.length > prevUnlocked.size) {
    await saveProfile(finalProfile, { syncCloud: true, immediate: true });
  } else {
    scheduleCloudSync();
  }

  const newlyUnlockedIds = finalProfile.unlockedAchievements.filter((id) => !prevUnlocked.has(id));
  return { profile: finalProfile, newlyUnlockedIds };
};

export const trackMatch = (
  result: TournamentResult,
  mode: GameMode,
  avgRating = 0,
  savedBudget = 0
): string[] => {
  const prevUnlocked = new Set(getProfile().unlockedAchievements);
  const profile = getProfile();
  profile.matchesPlayed += 1;

  if (avgRating > (profile.bestAvgRating || 0)) {
    profile.bestAvgRating = avgRating;
  }

  if (result.champion) {
    profile.wins += 1;
    if (mode === 'memory') profile.memoryWins += 1;
    if (mode === 'daily') {
      profile.dailyWins += 1;
      if (savedBudget > (profile.maxDailyWinSaved || 0)) {
        profile.maxDailyWinSaved = savedBudget;
      }
    }

    if (avgRating > 0 && (!profile.lowestWinAvgRating || avgRating < profile.lowestWinAvgRating)) {
      profile.lowestWinAvgRating = avgRating;
    }

    if (!profile.wonTactics.includes(result.tactic)) {
      profile.wonTactics.push(result.tactic);
    }

    const hadLowerMatches = result.matches.some((m) => m.bracket === 'lower');
    if (!hadLowerMatches) {
      profile.wonUpperRun = true;
    }

    const droppedInFirstMatch = result.matches.length > 0 && !result.matches[0].won;
    if (droppedInFirstMatch) {
      profile.wonLowerRun = true;
    }
  }

  const updatedProfile = writeLocalOnly(profile);
  void saveProfile(updatedProfile, { syncCloud: true, immediate: true });
  return updatedProfile.unlockedAchievements.filter((id) => !prevUnlocked.has(id));
};

export const hasPlayedDailyToday = (): boolean => {
  const profile = getProfile();
  const today = getTodayDateStr();
  return profile.dailyHistory.some((r) => r.date === today);
};

export const saveDailyResult = async (
  placement: string,
  taskCompleted: boolean,
  teamPower: number,
  moneySaved: number,
  themeTitle?: string
) => {
  const profile = getProfile();
  const today = getTodayDateStr();
  const yesterday = getYesterdayDateStr();
  const cleanPlacement = normalizePlacement(placement);
  const existingIdx = profile.dailyHistory.findIndex((r) => r.date === today);

  const record: DailyRecord = {
    date: today,
    placement: cleanPlacement,
    taskCompleted,
    themeTitle,
    avgRating: teamPower,
    moneySaved,
  };

  if (existingIdx !== -1) {
    profile.dailyHistory[existingIdx] = record;
  } else {
    profile.dailyHistory.push(record);
    profile.dailyCompleted += 1;
  }

  profile.dailyHistory = profile.dailyHistory.filter(
    (r) => r.date === today || r.date === yesterday
  );

  await saveProfile(profile, { syncCloud: true, immediate: true });

  if (auth.currentUser) {
    try {
      await setDoc(doc(db, 'daily_scores', `${today}_${auth.currentUser.uid}`), {
        date: today,
        nickname: profile.nickname || 'Anonymous',
        placement: cleanPlacement,
        taskCompleted,
        uid: auth.currentUser.uid,
        teamPower,
        moneySaved,
      });
    } catch (e) {
      console.error('Failed to save daily score:', e);
    }
  }
};

export const getLeaderboard = async (dateStr: string) => {
  const results: { name: string; score: string; task: boolean; power: number; saved: number }[] = [];

  try {
    const q = query(collection(db, 'daily_scores'), where('date', '==', dateStr));
    const snapshot = await getDocs(q);
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      results.push({
        name: data.nickname,
        score: normalizePlacement(data.placement || ''),
        task: Boolean(data.taskCompleted),
        power: data.teamPower || 0,
        saved: data.moneySaved || 0,
      });
    });
  } catch (e) {
    console.error('Failed to load leaderboard:', e);
  }

  if (results.length === 0) {
    const profile = getProfile();
    const myRecord = profile.dailyHistory.find((r) => r.date === dateStr);
    if (myRecord && profile.nickname) {
      results.push({
        name: profile.nickname,
        score: normalizePlacement(myRecord.placement),
        task: myRecord.taskCompleted,
        power: myRecord.avgRating || 0,
        saved: myRecord.moneySaved || 0,
      });
    }
  }

  return results;
};

export const searchUserByNickname = async (nickname: string): Promise<Friend | null> => {
  const q = query(collection(db, 'users'), where('nickname', '==', nickname));
  const snapshot = await getDocs(q);
  if (snapshot.empty) return null;
  const docData = snapshot.docs[0].data();
  return { uid: snapshot.docs[0].id, nickname: docData.nickname };
};

export const addFriendToProfile = async (friend: Friend) => {
  const profile = getProfile();
  if (!profile.friends.some((f) => f.uid === friend.uid)) {
    profile.friends.push(friend);
    await saveProfile(profile, { syncCloud: true, immediate: true });
  }
};

export const removeFriendFromProfile = async (friendUid: string) => {
  const profile = getProfile();
  profile.friends = profile.friends.filter((f) => f.uid !== friendUid);
  await saveProfile(profile, { syncCloud: true, immediate: true });
};

export const getFriendProfileById = async (uid: string): Promise<UserProfile | null> => {
  const docSnap = await getDoc(doc(db, 'users', uid));
  if (docSnap.exists()) {
    return hydrateProfile(docSnap.data() as Partial<UserProfile>);
  }
  return null;
};

export const grantTeamTagReward = async (
  teamTag: string,
  equipImmediately = false
): Promise<UserProfile> => {
  const profile = getProfile();
  const cleanTag = teamTag.trim();
  if (!cleanTag) return profile;

  const currentTags = sanitizeTeamTags(profile.unlockedTeamTags || []);
  const existingMatch = currentTags.find((t) => t.toLowerCase() === cleanTag.toLowerCase());
  if (!existingMatch) {
    currentTags.push(cleanTag);
  }
  const canonicalTag = existingMatch ?? cleanTag;

  const updated = hydrateProfile({
    ...profile,
    unlockedTeamTags: currentTags,
    equippedTeamTag: equipImmediately
      ? canonicalTag
      : profile.equippedTeamTag ?? canonicalTag,
  });

  return saveProfile(updated, { syncCloud: true, immediate: true });
};

export const equipTeamTag = async (teamTag: string | null): Promise<UserProfile> => {
  const profile = getProfile();

  if (teamTag === null) {
    const updated = hydrateProfile({
      ...profile,
      equippedTeamTag: null,
    });
    return saveProfile(updated, { syncCloud: true, immediate: true });
  }

  const target = teamTag.trim().toLowerCase();
  const matched = (profile.unlockedTeamTags || []).find((t) => t.toLowerCase() === target);
  if (!matched) return profile;

  const updated = hydrateProfile({
    ...profile,
    equippedTeamTag: matched,
  });
  return saveProfile(updated, { syncCloud: true, immediate: true });
};

const MATCH_SPEED_STORAGE_KEY = 'lpl_match_speed';
const VALID_MATCH_SPEEDS = new Set<MatchSpeed>(['normal', 'fast', 'super']);

export const getSavedMatchSpeed = (): MatchSpeed => {
  try {
    const raw = localStorage.getItem(MATCH_SPEED_STORAGE_KEY);
    if (raw && VALID_MATCH_SPEEDS.has(raw as MatchSpeed)) {
      return raw as MatchSpeed;
    }
  } catch {
    // ignore storage access issues
  }
  return 'normal';
};

export const saveMatchSpeed = (nextSpeed: MatchSpeed): void => {
  try {
    if (VALID_MATCH_SPEEDS.has(nextSpeed)) {
      localStorage.setItem(MATCH_SPEED_STORAGE_KEY, nextSpeed);
    }
  } catch {
    // ignore storage access issues
  }
};

export const SECRET_MAP_SEQUENCE = [
  'radiant-1',
  'radiant-2',
  'radiant-3',
  'radiant-4',
  'radiant-5',
  'dire-1',
  'dire-2',
  'dire-3',
  'dire-4',
  'dire-5',
] as const;

export const LAST_PICK_LEGEND_ACHIEVEMENT_ID = 'last_pick_legend';

export const unlockSecretAchievement = async (achievementId: string): Promise<boolean> => {
  const profile = getProfile();
  const prevSet = new Set(profile.unlockedAchievements);

  if (!profile.unlockedAchievements.includes(achievementId)) {
    profile.unlockedAchievements.push(achievementId);
  }

  const updatedProfile = writeLocalOnly(profile);
  const unlockedNow = updatedProfile.unlockedAchievements.includes(achievementId) && !prevSet.has(achievementId);

  if (unlockedNow) {
    await saveProfile(updatedProfile, { syncCloud: true, immediate: true });
  } else {
    scheduleCloudSync();
  }

  return unlockedNow;
};