import { useState, useMemo, useEffect, useRef } from 'react';
import {
  getProfile,
  saveProfile,
  equipTeamTag,
  registerUser,
  loginUser,
  logoutUser,
  searchUserByNickname,
  addFriendToProfile,
  removeFriendFromProfile,
  getFriendProfileById,
  syncCloudProfileNow,
} from '../utils/storage';
import type { UserProfile, Friend } from '../utils/storage';
import { ALL_ACHIEVEMENTS } from '../utils/achievements';
import type { AchievementCategory, AchievementTier } from '../utils/achievements';
import { ALL_PLAYERS, normalizePlacement } from '../utils/draft';
import { getTeamTagTier, getAllUniqueTeams, type TeamTagTier } from '../utils/teamRewards';
import type { Player, Position } from '../types';
import { auth } from '../utils/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import AchievementIcon from './AchievementIcon';

const CATEGORY_TABS: { id: AchievementCategory; label: string }[] = [
  { id: 'matches', label: 'Matches' },
  { id: 'wins', label: 'Victories' },
  { id: 'daily', label: 'Daily' },
  { id: 'special', label: 'Mastery' },
];

const TIER_STYLES: Record<AchievementTier, { badge: string; tag: string }> = {
  bronze: {
    badge: 'border-orange-500/45 bg-orange-950/35 text-orange-300',
    tag: 'BRONZE',
  },
  silver: {
    badge: 'border-slate-300/45 bg-slate-500/15 text-slate-200',
    tag: 'SILVER',
  },
  gold: {
    badge: 'border-amber-400/65 bg-amber-500/15 text-amber-300',
    tag: 'GOLD',
  },
  diamond: {
    badge: 'border-cyan-300/60 bg-cyan-950/35 text-cyan-200',
    tag: 'DIAMOND',
  },
};

const ACHIEVEMENT_TIER_WEIGHT: Record<AchievementTier, number> = {
  bronze: 0,
  silver: 1,
  gold: 2,
  diamond: 3,
};

const TEAM_TAG_RARITY_STYLES: Record<
  TeamTagTier,
  {
    inlineBracket: string;
    activeBtn: string;
    idleBtn: string;
    label: string;
    sectionHeader: string;
  }
> = {
  diamond: {
    inlineBracket: 'text-cyan-200 drop-shadow-[0_0_8px_rgba(103,232,249,0.35)]',
    activeBtn: 'bg-cyan-300 text-slate-950 border-cyan-200 shadow-[0_0_12px_rgba(103,232,249,0.3)]',
    idleBtn: 'bg-cyan-950/35 text-cyan-200 border-cyan-300/45 hover:border-cyan-200',
    label: 'DIAMOND',
    sectionHeader: 'text-cyan-200 border-cyan-300/25',
  },
  gold: {
    inlineBracket: 'text-ti9-accent',
    activeBtn: 'bg-ti9-accent text-ti9-dark border-ti9-accent',
    idleBtn: 'bg-ti9-accent/10 text-ti9-accent border-ti9-accent/45 hover:border-ti9-accent',
    label: 'GOLD',
    sectionHeader: 'text-ti9-accent border-ti9-accent/25',
  },
  silver: {
    inlineBracket: 'text-slate-200',
    activeBtn: 'bg-slate-200 text-slate-950 border-white',
    idleBtn: 'bg-ti9-dark text-slate-300 border-slate-400/30 hover:border-slate-200',
    label: 'SILVER',
    sectionHeader: 'text-slate-300 border-white/10',
  },
};

const TAG_TIER_ORDER: TeamTagTier[] = ['diamond', 'gold', 'silver'];

function parseDailyRecordDate(rawDate: string): { year: number; month: number; sortKey: number } {
  const isoMatch = rawDate.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const safeMonth = month >= 1 && month <= 12 ? month : 1;
    const safeDay = day >= 1 && day <= 31 ? day : 1;
    return {
      year,
      month: safeMonth,
      sortKey: year * 10000 + safeMonth * 100 + safeDay,
    };
  }

  const parsed = new Date(rawDate);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getFullYear();
    const month = parsed.getMonth() + 1;
    const day = parsed.getDate();
    return {
      year,
      month,
      sortKey: year * 10000 + month * 100 + day,
    };
  }

  return { year: 0, month: 0, sortKey: 0 };
}

function NicknameWithTeamTag({
  nickname,
  teamTag,
  className = 'text-xl font-black text-white',
}: {
  nickname: string;
  teamTag: string | null;
  className?: string;
}) {
  const tier = teamTag ? getTeamTagTier(teamTag) : null;
  const tagStyle = tier ? TEAM_TAG_RARITY_STYLES[tier] : null;

  return (
    <span
      className={`inline-flex items-baseline gap-1.5 flex-wrap min-w-0 font-sans font-black break-words ${className}`}
    >
      <span className="break-words">{nickname}</span>
      {teamTag && tagStyle && (
        <span className={`break-words ${tagStyle.inlineBracket}`}>
          [{teamTag}]
        </span>
      )}
    </span>
  );
}

type FavoriteSlot = { player: Player; count: number } | null;

function computeTopLineup(favoritePlayers: Record<string, number>): FavoriteSlot[] {
  const allSelected = Object.entries(favoritePlayers || {})
    .map(([id, count]) => ({ player: ALL_PLAYERS.find((p) => p.id === id), count }))
    .filter((item): item is { player: Player; count: number } => item.player !== undefined)
    .sort((a, b) => b.count - a.count);

  const slots: FavoriteSlot[] = [null, null, null, null, null];
  for (const item of allSelected) {
    for (let i = 0; i < 5; i++) {
      if (slots[i] === null && item.player.positions.includes((i + 1) as Position)) {
        slots[i] = item;
        break;
      }
    }
  }
  return slots;
}

function ProfileStatsGrid({ profile, compact = false }: { profile: UserProfile; compact?: boolean }) {
  const items = [
    { value: profile.matchesPlayed, label: 'Matches', color: 'text-ti9-teal' },
    { value: profile.wins, label: 'Wins', color: 'text-ti9-accent' },
    { value: profile.memoryWins || 0, label: 'Memory W', color: 'text-purple-400' },
    { value: profile.dailyWins || 0, label: 'Daily W', color: 'text-sky-400' },
  ];

  return (
    <div className={`grid grid-cols-4 ${compact ? 'gap-1.5 mb-4' : 'gap-2 mb-5'}`}>
      {items.map((item) => (
        <div
          key={item.label}
          className="bg-ti9-panel p-2.5 rounded-xl text-center border border-white/5"
        >
          <div
            className={`font-mono font-black ${item.color} ${
              compact ? 'text-base' : 'text-lg md:text-xl'
            }`}
          >
            {item.value}
          </div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">
            {item.label}
          </div>
        </div>
      ))}
    </div>
  );
}

function AchievementShowcase({
  pinnedIds,
  compact = false,
}: {
  pinnedIds: string[];
  compact?: boolean;
}) {
  const validPinned = pinnedIds.filter((id) => ALL_ACHIEVEMENTS.some((a) => a.id === id));

  return (
    <div className={`grid grid-cols-3 ${compact ? 'gap-1.5 mb-4' : 'gap-2 sm:gap-2.5'}`}>
      {[0, 1, 2].map((i) => {
        const ach = ALL_ACHIEVEMENTS.find((a) => a.id === validPinned[i]);
        const tier = ach ? TIER_STYLES[ach.tier] ?? TIER_STYLES.gold : null;

        return (
          <div
            key={i}
            title={ach ? `${ach.title} — ${ach.desc}` : 'Empty showcase slot'}
            className={`rounded-xl border flex flex-col items-center justify-center text-center transition min-w-0 ${
              compact ? 'p-2 min-h-[78px]' : 'p-2 sm:p-3 min-h-[84px] sm:min-h-[92px]'
            } ${
              ach && tier
                ? `${tier.badge} shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]`
                : 'bg-ti9-dark/60 border-dashed border-white/10 text-slate-500'
            }`}
          >
            {ach ? (
              <>
                <div className="mb-1 shrink-0">
                  <AchievementIcon
                    icon={ach.icon}
                    className={compact ? 'w-4 h-4' : 'w-4 h-4 sm:w-6 sm:h-6'}
                  />
                </div>
                <div
                  className={`font-bold leading-[1.15] text-white break-words hyphens-auto w-full ${
                    compact ? 'text-[9.5px]' : 'text-[9.5px] sm:text-[11px]'
                  }`}
                >
                  {ach.title}
                </div>
              </>
            ) : (
              <span className="text-[10px] uppercase tracking-wider opacity-40">Empty</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function FavoriteLineupGrid({
  slots,
  compact = false,
}: {
  slots: FavoriteSlot[];
  compact?: boolean;
}) {
  if (slots.every((p) => p === null)) {
    return <p className="text-xs text-slate-500">No players drafted yet.</p>;
  }

  return (
    <div className="grid grid-cols-5 gap-1.5">
      {slots.map((found, index) => {
        const pos = index + 1;
        return (
          <div
            key={pos}
            className={`${
              compact ? 'bg-ti9-panel p-1.5' : 'bg-ti9-dark/80 p-2'
            } rounded-lg text-center border border-white/5`}
          >
            <div className="text-[9px] font-mono font-bold text-ti9-teal mb-1">POS {pos}</div>
            {found ? (
              <>
                <div className="font-bold text-xs text-white truncate">{found.player.nickname}</div>
                <div className="text-[10px] font-mono text-ti9-accent mt-0.5">{found.count}x</div>
              </>
            ) : (
              <div className="text-xs opacity-30 py-2">—</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function Profile({ onBack }: { onBack: () => void }) {
  const [profile, setProfile] = useState<UserProfile>(getProfile());
  const [isLoggedIn, setIsLoggedIn] = useState(!!auth.currentUser);
  const [isLoginMode, setIsLoginMode] = useState(true);
  const [equippingTag, setEquippingTag] = useState(false);
  const tagActionSeqRef = useRef(0);

  const [formData, setFormData] = useState({ nickname: '', email: '', password: '' });
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [expandedYears, setExpandedYears] = useState<Record<number, boolean>>({});
  const [expandedMonths, setExpandedMonths] = useState<Record<string, boolean>>({});
  const [activeTab, setActiveTab] = useState<'achievements' | 'daily' | 'friends'>('achievements');
  const [achCategory, setAchCategory] = useState<AchievementCategory>('matches');

  const [searchNick, setSearchNick] = useState('');
  const [searchResult, setSearchResult] = useState<Friend | null>(null);
  const [searchError, setSearchError] = useState('');
  const [viewingFriend, setViewingFriend] = useState<UserProfile | null>(null);

  useEffect(() => {
    const initial = getProfile();
    setProfile(initial);
    const seqAtMount = tagActionSeqRef.current;

    if (auth.currentUser) {
      syncCloudProfileNow().then((synced) => {
        if (tagActionSeqRef.current === seqAtMount) {
          setProfile(synced);
        }
      });
    }

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setIsLoggedIn(!!user);
      const seqAtAuth = tagActionSeqRef.current;
      if (user) {
        syncCloudProfileNow().then((synced) => {
          if (tagActionSeqRef.current === seqAtAuth) {
            setProfile(synced);
          }
        });
      } else {
        setProfile(getProfile());
      }
    });
    return () => unsubscribe();
  }, []);

  const handleSelectTag = async (nextTag: string | null) => {
    if (equippingTag) return;
    const actionId = ++tagActionSeqRef.current;
    setEquippingTag(true);

    setProfile((prev) => ({
      ...prev,
      equippedTeamTag: nextTag,
    }));

    try {
      await equipTeamTag(nextTag);
      const freshProfile = getProfile();
      if (tagActionSeqRef.current === actionId) {
        setProfile(freshProfile);
      }
    } finally {
      if (tagActionSeqRef.current === actionId) {
        setEquippingTag(false);
      }
    }
  };

  const handleAuthAction = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      if (isLoginMode) {
        await loginUser(formData.email, formData.password);
      } else {
        if (!formData.nickname.trim()) throw new Error('Enter a nickname');
        await registerUser(formData.email, formData.password, formData.nickname.trim());
      }
      setProfile(getProfile());
    } catch (err: any) {
      if (err.code === 'auth/email-already-in-use') setErrorMsg('Email already in use');
      else if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential')
        setErrorMsg('Invalid email or password');
      else if (err.code === 'auth/user-not-found') setErrorMsg('User not found');
      else if (err.code === 'auth/weak-password')
        setErrorMsg('Password must be at least 6 characters');
      else setErrorMsg(err.message || 'Authentication error');
    }
    setLoading(false);
  };

  const handleLogout = async () => {
    await logoutUser();
    setProfile(getProfile());
    setFormData({ nickname: '', email: '', password: '' });
  };

  const handleSearchFriend = async () => {
    if (!searchNick.trim()) return;
    setSearchError('');
    setSearchResult(null);

    if (searchNick.trim() === profile.nickname) {
      setSearchError('This is your nickname');
      return;
    }

    const found = await searchUserByNickname(searchNick.trim());
    if (found) setSearchResult(found);
    else setSearchError('Player not found');
  };

  const handleAddFriend = async (friend: Friend) => {
    await addFriendToProfile(friend);
    setProfile(getProfile());
    setSearchResult(null);
    setSearchNick('');
  };

  const handleRemoveFriend = async (uid: string) => {
    if (confirm('Remove friend?')) {
      await removeFriendFromProfile(uid);
      setProfile(getProfile());
    }
  };

  const handleViewFriend = async (uid: string) => {
    const friendProfile = await getFriendProfileById(uid);
    if (friendProfile) setViewingFriend(friendProfile);
  };

  const topPlayers = useMemo(
    () => computeTopLineup(profile.favoritePlayers),
    [profile.favoritePlayers]
  );

  const friendTopPlayers = useMemo(
    () => (viewingFriend ? computeTopLineup(viewingFriend.favoritePlayers) : []),
    [viewingFriend]
  );

  const validPinnedIds = useMemo(
    () => profile.pinnedAchievements.filter((id) => ALL_ACHIEVEMENTS.some((a) => a.id === id)),
    [profile.pinnedAchievements]
  );

  const togglePin = (id: string) => {
    let newPinned = [...validPinnedIds];
    if (newPinned.includes(id)) {
      newPinned = newPinned.filter((p) => p !== id);
    } else {
      if (newPinned.length >= 3) {
        return;
      }
      newPinned.push(id);
    }
    const newProfile = { ...profile, pinnedAchievements: newPinned };
    setProfile(newProfile);
    saveProfile(newProfile);
  };

  const filteredAchievements = useMemo(() => {
    const unlockedSet = new Set(profile.unlockedAchievements);
    return ALL_ACHIEVEMENTS.filter((a) => a.category === achCategory).sort((a, b) => {
      const aUnlocked = unlockedSet.has(a.id) ? 0 : 1;
      const bUnlocked = unlockedSet.has(b.id) ? 0 : 1;
      if (aUnlocked !== bUnlocked) return aUnlocked - bUnlocked;
      return ACHIEVEMENT_TIER_WEIGHT[a.tier] - ACHIEVEMENT_TIER_WEIGHT[b.tier];
    });
  }, [achCategory, profile.unlockedAchievements]);

  const unlockedCount = profile.unlockedAchievements.length;
  const totalCount = ALL_ACHIEVEMENTS.length;
  const progressPct = Math.round((unlockedCount / totalCount) * 100);

  const totalUniqueTags = useMemo(() => getAllUniqueTeams().length, []);
  const unlockedTagsCount = (profile.unlockedTeamTags || []).length;

  const groupedUnlockedTags = useMemo(() => {
    const groups: Record<TeamTagTier, string[]> = {
      diamond: [],
      gold: [],
      silver: [],
    };
    for (const tag of profile.unlockedTeamTags || []) {
      groups[getTeamTagTier(tag)].push(tag);
    }
    return groups;
  }, [profile.unlockedTeamTags]);

  const dailyHierarchy = useMemo(() => {
    type EnrichedRecord = {
      record: UserProfile['dailyHistory'][number];
      year: number;
      month: number;
      sortKey: number;
      index: number;
    };

    const enriched: EnrichedRecord[] = (profile.dailyHistory || []).map((record, index) => {
      const info = parseDailyRecordDate(record.date);
      return { record, index, ...info };
    });

    const yearMap = new Map<number, Map<number, EnrichedRecord[]>>();

    for (const item of enriched) {
      if (!yearMap.has(item.year)) {
        yearMap.set(item.year, new Map<number, EnrichedRecord[]>());
      }
      const monthMap = yearMap.get(item.year)!;
      if (!monthMap.has(item.month)) {
        monthMap.set(item.month, []);
      }
      monthMap.get(item.month)!.push(item);
    }

    return Array.from(yearMap.entries())
      .sort(([yearA], [yearB]) => yearB - yearA)
      .map(([year, monthMap]) => {
        const months = Array.from(monthMap.entries())
          .sort(([monthA], [monthB]) => monthB - monthA)
          .map(([month, items]) => {
            const sortedItems = [...items].sort((a, b) => {
              if (b.sortKey !== a.sortKey) return b.sortKey - a.sortKey;
              return b.index - a.index;
            });
            const monthLabel =
              year > 0 && month >= 1 && month <= 12
                ? new Date(year, month - 1, 1).toLocaleString('en-US', { month: 'long' })
                : 'Other';
            const key = `${year}-${String(month).padStart(2, '0')}`;
            return {
              key,
              month,
              label: monthLabel,
              records: sortedItems.map((x) => x.record),
            };
          });

        const totalInYear = months.reduce((sum, m) => sum + m.records.length, 0);
        return {
          year,
          label: year > 0 ? String(year) : 'Other',
          totalCount: totalInYear,
          months,
        };
      });
  }, [profile.dailyHistory]);

  return (
    <div className="min-h-screen bg-ti9-dark text-ti9-light p-4 pb-24">
      <div className="flex justify-between items-center mb-5">
        <button onClick={onBack} className="text-ti9-accent hover:underline font-bold">
          ← Back
        </button>
        <span className="text-xs font-extrabold uppercase tracking-widest text-slate-400">
          Player Profile
        </span>
        <div className="w-12" />
      </div>

      {!isLoggedIn ? (
        <div className="bg-ti9-panel p-6 rounded-2xl border border-ti9-accent/30 mb-4 max-w-sm mx-auto shadow-xl">
          <h2 className="text-xl font-black mb-4 text-center text-white">
            {isLoginMode ? 'Sign In' : 'Create Account'}
          </h2>
          {errorMsg && (
            <div className="bg-rose-950/60 border border-rose-500/50 text-rose-200 text-xs p-2.5 rounded-lg mb-3">
              {errorMsg}
            </div>
          )}
          <div className="space-y-3">
            {!isLoginMode && (
              <input
                type="text"
                placeholder="Nickname"
                value={formData.nickname}
                onChange={(e) => setFormData({ ...formData, nickname: e.target.value })}
                className="w-full bg-ti9-dark p-2.5 rounded-lg border border-ti9-accent/30 text-sm text-white outline-none focus:border-ti9-accent"
              />
            )}
            <input
              type="email"
              placeholder="Email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              className="w-full bg-ti9-dark p-2.5 rounded-lg border border-ti9-accent/30 text-sm text-white outline-none focus:border-ti9-accent"
            />
            <input
              type="password"
              placeholder="Password"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              className="w-full bg-ti9-dark p-2.5 rounded-lg border border-ti9-accent/30 text-sm text-white outline-none focus:border-ti9-accent"
            />
            <button
              onClick={handleAuthAction}
              disabled={loading}
              className="w-full bg-ti9-accent text-ti9-dark font-extrabold py-2.5 rounded-lg hover:bg-amber-400 transition"
            >
              {loading ? '...' : isLoginMode ? 'Sign In' : 'Register'}
            </button>
          </div>
          <div className="text-center mt-4">
            <button
              onClick={() => {
                setIsLoginMode(!isLoginMode);
                setErrorMsg('');
              }}
              className="text-xs font-semibold text-ti9-teal hover:underline"
            >
              {isLoginMode ? 'No account? Register' : 'Already have an account? Sign In'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="relative overflow-hidden bg-gradient-to-b from-ti9-panel to-ti9-dark/95 p-4 sm:p-5 rounded-2xl border border-ti9-accent/40 mb-4 flex items-center gap-3.5 shadow-lg">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-ti9-dark border border-ti9-accent/50 flex items-center justify-center text-ti9-accent shrink-0">
              <AchievementIcon icon="aegis" className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div className="min-w-0 flex-1">
              <NicknameWithTeamTag
                nickname={profile.nickname}
                teamTag={profile.equippedTeamTag}
                className="text-lg sm:text-xl font-black text-white"
              />
              <div className="text-xs text-slate-400 truncate mt-0.5">{profile.email}</div>
            </div>
          </div>

          <ProfileStatsGrid profile={profile} />

          <div className="bg-ti9-panel p-4 rounded-2xl mb-4 border border-ti9-accent/20">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[11px] font-extrabold uppercase tracking-widest text-ti9-accent">
                Showcase of Achievements
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                {validPinnedIds.length}/3
              </span>
            </div>
            <AchievementShowcase pinnedIds={validPinnedIds} />
          </div>

          <div className="bg-ti9-panel p-4 rounded-2xl mb-4 border border-white/5">
            <h3 className="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 mb-3">
              Most Drafted Lineup
            </h3>
            <FavoriteLineupGrid slots={topPlayers} />
          </div>

          <div className="bg-ti9-panel rounded-2xl mb-5 border border-white/5 overflow-hidden">
            <button
              type="button"
              onClick={() => setTagsExpanded((prev) => !prev)}
              className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition"
            >
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-[11px] font-extrabold uppercase tracking-widest text-slate-400">
                  Team Tags
                </h3>
                {profile.equippedTeamTag && (
                  <span className="text-xs font-bold text-ti9-accent truncate">
                    [{profile.equippedTeamTag}]
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="text-[11px] font-mono font-bold text-ti9-accent">
                  {unlockedTagsCount} / {totalUniqueTags}
                </span>
                <span className="text-xs font-bold text-slate-400">
                  {tagsExpanded ? '▲' : '▼'}
                </span>
              </div>
            </button>

            {tagsExpanded && (
              <div className="px-4 pb-4 pt-1 border-t border-white/5 space-y-3.5 font-sans">
                {unlockedTagsCount === 0 ? (
                  <p className="text-xs text-slate-500 pt-1">
                    Win tournaments or Daily Challenges to unlock team tags.
                  </p>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-slate-400">Equipped tag</span>
                      <button
                        type="button"
                        disabled={equippingTag}
                        onClick={() => void handleSelectTag(null)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                          !profile.equippedTeamTag
                            ? 'bg-ti9-accent text-ti9-dark border-ti9-accent'
                            : 'bg-ti9-dark text-slate-400 border-white/10 hover:text-white'
                        }`}
                      >
                        None
                      </button>
                    </div>

                    {TAG_TIER_ORDER.map((tier) => {
                      const tagsInTier = groupedUnlockedTags[tier];
                      if (tagsInTier.length === 0) return null;
                      const style = TEAM_TAG_RARITY_STYLES[tier];

                      return (
                        <div key={tier} className="space-y-1.5">
                          <div
                            className={`flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider pb-1 border-b ${style.sectionHeader}`}
                          >
                            <span>{style.label}</span>
                            <span className="font-mono opacity-80">{tagsInTier.length}</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {tagsInTier.map((tag) => {
                              const active =
                                (profile.equippedTeamTag || '').toLowerCase() === tag.toLowerCase();
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  disabled={equippingTag}
                                  onClick={() => void handleSelectTag(tag)}
                                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                                    active ? style.activeBtn : style.idleBtn
                                  }`}
                                >
                                  [{tag}]
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex bg-ti9-panel p-1 rounded-xl border border-white/5 mb-4">
            {(
              [
                { id: 'achievements', label: 'Achievements' },
                { id: 'daily', label: 'Daily Log' },
                { id: 'friends', label: `Friends (${profile.friends.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 py-2 rounded-lg font-bold text-xs transition ${
                  activeTab === tab.id
                    ? 'bg-ti9-accent text-ti9-dark shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'achievements' && (
            <div className="space-y-3">
              <div className="bg-ti9-panel p-3.5 rounded-xl border border-ti9-accent/20">
                <div className="flex justify-between items-center text-xs font-bold mb-2">
                  <span className="uppercase tracking-wider text-slate-300">Completion</span>
                  <span className="font-mono text-ti9-accent">
                    {unlockedCount} / {totalCount} ({progressPct}%)
                  </span>
                </div>
                <div className="w-full h-1.5 bg-ti9-dark rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-ti9-teal to-ti9-accent transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {CATEGORY_TABS.map((cat) => {
                  const catItems = ALL_ACHIEVEMENTS.filter((a) => a.category === cat.id);
                  const catUnlocked = catItems.filter((a) =>
                    profile.unlockedAchievements.includes(a.id)
                  ).length;
                  const isActive = achCategory === cat.id;

                  return (
                    <button
                      key={cat.id}
                      onClick={() => setAchCategory(cat.id)}
                      className={`py-2 px-1 rounded-lg border text-center transition ${
                        isActive
                          ? 'bg-ti9-accent/15 border-ti9-accent text-white'
                          : 'bg-ti9-panel/60 border-white/5 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="text-[11px] font-bold">{cat.label}</div>
                      <div className="text-[10px] font-mono opacity-75">
                        {catUnlocked}/{catItems.length}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2">
                {filteredAchievements.map((ach) => {
                  const isUnlocked = profile.unlockedAchievements.includes(ach.id);
                  const isPinned = validPinnedIds.includes(ach.id);
                  const tier = TIER_STYLES[ach.tier] ?? TIER_STYLES.gold;

                  return (
                    <div
                      key={ach.id}
                      className={`flex items-center gap-3 p-3 rounded-xl border transition ${
                        isUnlocked
                          ? 'bg-ti9-panel border-white/10'
                          : 'bg-ti9-panel/40 border-white/5 opacity-45'
                      }`}
                    >
                      <div
                        className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                          isUnlocked
                            ? tier.badge
                            : 'bg-ti9-dark border-white/10 text-slate-500'
                        }`}
                      >
                        <AchievementIcon icon={ach.icon} className="w-5 h-5" />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-white truncate">
                            {ach.title}
                          </span>
                          <span
                            className={`text-[9px] font-mono font-extrabold px-1.5 py-0.2 rounded border ${tier.badge}`}
                          >
                            {tier.tag}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 leading-snug">
                          {ach.desc}
                        </div>
                      </div>

                      {isUnlocked && (
                        <button
                          onClick={() => togglePin(ach.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition border shrink-0 ${
                            isPinned
                              ? 'bg-ti9-accent text-ti9-dark border-ti9-accent'
                              : 'bg-ti9-dark/60 text-ti9-accent border-ti9-accent/40 hover:bg-ti9-accent/15'
                          }`}
                        >
                          {isPinned ? 'Pinned' : 'Pin'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'friends' && (
            <div className="space-y-4">
              <div className="bg-ti9-panel p-4 rounded-xl border border-ti9-accent/20">
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Search player by nickname..."
                    value={searchNick}
                    onChange={(e) => setSearchNick(e.target.value)}
                    className="flex-1 bg-ti9-dark p-2.5 rounded-lg border border-ti9-accent/30 text-sm text-white outline-none focus:border-ti9-accent"
                  />
                  <button
                    onClick={handleSearchFriend}
                    className="bg-ti9-accent text-ti9-dark font-extrabold px-4 rounded-lg text-xs uppercase tracking-wider hover:bg-amber-400 transition"
                  >
                    Find
                  </button>
                </div>
                {searchError && <div className="text-rose-400 text-xs mt-2">{searchError}</div>}

                {searchResult && (
                  <div className="mt-3 p-3 bg-ti9-dark rounded-lg border border-ti9-accent/30 flex justify-between items-center">
                    <span className="font-bold text-sm">{searchResult.nickname}</span>
                    {profile.friends.some((f) => f.uid === searchResult.uid) ? (
                      <span className="text-xs text-slate-400">Already added</span>
                    ) : (
                      <button
                        onClick={() => handleAddFriend(searchResult)}
                        className="bg-emerald-600 text-white text-xs px-3 py-1.5 rounded-lg font-bold hover:bg-emerald-500"
                      >
                        Add Friend
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="bg-ti9-panel rounded-xl border border-white/5 overflow-hidden">
                {profile.friends.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Your friends list is empty.
                  </div>
                ) : (
                  <div className="divide-y divide-white/5">
                    {profile.friends.map((friend) => (
                      <div
                        key={friend.uid}
                        className="p-3.5 flex justify-between items-center hover:bg-white/[0.02]"
                      >
                        <span className="font-bold text-sm">{friend.nickname}</span>
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleViewFriend(friend.uid)}
                            className="text-xs font-bold bg-ti9-dark border border-ti9-accent/30 text-ti9-accent px-2.5 py-1 rounded-lg hover:bg-ti9-accent hover:text-ti9-dark transition"
                          >
                            Profile
                          </button>
                          <button
                            onClick={() => handleRemoveFriend(friend.uid)}
                            className="text-xs text-rose-400 border border-rose-500/20 px-2.5 py-1 rounded-lg hover:bg-rose-950/40 transition"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'daily' && (
            <div className="space-y-2.5">
              {dailyHierarchy.length === 0 ? (
                <div className="bg-ti9-panel p-6 text-center text-xs text-slate-400 rounded-xl border border-white/5">
                  No Daily Challenges played yet.
                </div>
              ) : (
                dailyHierarchy.map((yearGroup) => {
                  const isYearOpen = !!expandedYears[yearGroup.year];

                  return (
                    <div
                      key={yearGroup.label}
                      className="bg-ti9-panel rounded-xl border border-white/10 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedYears((prev) => ({
                            ...prev,
                            [yearGroup.year]: !prev[yearGroup.year],
                          }))
                        }
                        className="w-full px-4 py-3 flex items-center justify-between text-left bg-ti9-dark/70 hover:bg-ti9-dark transition"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-black text-sm text-ti9-accent">
                            {yearGroup.label}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            ({yearGroup.totalCount})
                          </span>
                        </div>
                        <span className="text-xs font-bold text-slate-400">
                          {isYearOpen ? '▲' : '▼'}
                        </span>
                      </button>

                      {isYearOpen && (
                        <div className="p-2.5 space-y-2 border-t border-white/5">
                          {yearGroup.months.map((monthGroup) => {
                            const isMonthOpen = !!expandedMonths[monthGroup.key];

                            return (
                              <div
                                key={monthGroup.key}
                                className="rounded-lg border border-white/5 bg-ti9-dark/40 overflow-hidden"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedMonths((prev) => ({
                                      ...prev,
                                      [monthGroup.key]: !prev[monthGroup.key],
                                    }))
                                  }
                                  className="w-full px-3.5 py-2 flex items-center justify-between text-left hover:bg-white/[0.03] transition"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="font-extrabold text-xs uppercase tracking-wider text-slate-200">
                                      {monthGroup.label}
                                    </span>
                                    <span className="text-[10px] font-mono text-slate-400">
                                      {monthGroup.records.length}
                                    </span>
                                  </div>
                                  <span className="text-[11px] font-bold text-slate-400">
                                    {isMonthOpen ? '▲' : '▼'}
                                  </span>
                                </button>

                                {isMonthOpen && (
                                  <div className="divide-y divide-white/5 border-t border-white/5 bg-ti9-panel/60">
                                    {monthGroup.records.map((record, i) => (
                                      <div
                                        key={`${monthGroup.key}-${record.date}-${i}`}
                                        className="px-3.5 py-2.5 flex justify-between items-center text-sm"
                                      >
                                        <div>
                                          <div className="font-mono font-bold text-xs text-slate-300">
                                            {record.date}
                                          </div>
                                          <div className="text-xs font-semibold text-white mt-0.5">
                                            {normalizePlacement(record.placement)}
                                          </div>
                                        </div>
                                        {record.taskCompleted ? (
                                          <span
                                            className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30"
                                            title="Extra task completed"
                                          >
                                            <AchievementIcon icon="star" className="w-3.5 h-3.5" />
                                            <span>Task</span>
                                          </span>
                                        ) : (
                                          <span className="text-[11px] text-slate-500">—</span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          <div className="mt-8 pt-4 border-t border-white/10 flex justify-center">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full max-w-xs py-2.5 px-4 rounded-xl text-xs font-extrabold uppercase tracking-wider text-rose-400 hover:text-rose-300 bg-rose-950/30 border border-rose-500/25 hover:bg-rose-950/50 transition"
            >
              Logout
            </button>
          </div>
        </>
      )}

      {viewingFriend && (
        <div
          onClick={() => setViewingFriend(null)}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-ti9-dark w-full max-w-sm rounded-2xl border border-ti9-accent/60 p-5 relative max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <button
              onClick={() => setViewingFriend(null)}
              className="absolute top-3 right-4 text-xl text-slate-400 hover:text-white"
            >
              ×
            </button>

            <div className="flex items-center gap-3 mb-4 pb-4 border-b border-white/10">
              <div className="w-12 h-12 rounded-xl bg-ti9-panel border border-ti9-accent/50 flex items-center justify-center text-ti9-accent shrink-0">
                <AchievementIcon icon="aegis" className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <NicknameWithTeamTag
                  nickname={viewingFriend.nickname}
                  teamTag={viewingFriend.equippedTeamTag}
                  className="text-lg font-black text-white"
                />
                <div className="text-[11px] font-mono text-slate-400">
                  Achievements: {viewingFriend.unlockedAchievements.length}/{totalCount}
                </div>
              </div>
            </div>

            <ProfileStatsGrid profile={viewingFriend} compact />

            <div className="mb-2">
              <h4 className="text-[10px] font-extrabold uppercase tracking-widest text-ti9-accent">
                Showcase of Achievements
              </h4>
            </div>
            <AchievementShowcase pinnedIds={viewingFriend.pinnedAchievements} compact />

            <div className="mb-4">
              <h4 className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-2">
                Most Drafted Lineup
              </h4>
              <FavoriteLineupGrid slots={friendTopPlayers} compact />
            </div>

            <button
              onClick={() => setViewingFriend(null)}
              className="w-full bg-ti9-panel py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider border border-ti9-accent/30 hover:bg-ti9-accent hover:text-ti9-dark transition"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}