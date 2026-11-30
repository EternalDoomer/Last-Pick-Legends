import { ALL_TEAMS } from './draft';

export type RewardCaseSource = 'daily_task' | 'daily_no_task' | 'other_mode';
export type TeamTagTier = 'diamond' | 'gold' | 'silver';

const TI_CHAMPION_PATTERNS = [
  'natus vincere',
  'navi',
  'invictus',
  'ig',
  'alliance',
  'newbee',
  'evil geniuses',
  'eg',
  'wings',
  'liquid',
  'og',
  'spirit',
  'tundra',
];

const ACCOMPLISHED_GOLD_PATTERNS = [
  'lgd',
  'secret',
  'virtus',
  'vp',
  'fnatic',
  'vici',
  'gaimin',
  'falcons',
  'cdec',
  'digital chaos',
  'tsm',
  'tnc',
];

export function isTiChampionTeam(teamName: string): boolean {
  const lower = teamName.toLowerCase();
  return TI_CHAMPION_PATTERNS.some((pattern) => lower.includes(pattern));
}

export function getTeamTagTier(teamName: string): TeamTagTier {
  if (isTiChampionTeam(teamName)) {
    return 'diamond';
  }
  const lower = teamName.toLowerCase();
  if (ACCOMPLISHED_GOLD_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return 'gold';
  }
  return 'silver';
}

export function getAllUniqueTeams(): string[] {
  const seen = new Set<string>();
  const teams: string[] = [];

  for (const item of ALL_TEAMS) {
    const clean = item.team.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      teams.push(clean);
    }
  }

  return teams;
}

export function getRewardPools(unlockedTags: string[]) {
  const unlockedSet = new Set(unlockedTags.map((t) => t.toLowerCase()));
  const allTeams = getAllUniqueTeams();

  const tiChampions = allTeams.filter((t) => isTiChampionTeam(t));
  const regularTeams = allTeams.filter((t) => !isTiChampionTeam(t));

  const availableChampions = tiChampions.filter((t) => !unlockedSet.has(t.toLowerCase()));
  const availableRegular = regularTeams.filter((t) => !unlockedSet.has(t.toLowerCase()));

  return {
    tiChampions,
    regularTeams,
    availableChampions,
    availableRegular,
  };
}

export function pickTeamReward(
  source: RewardCaseSource,
  unlockedTags: string[]
): {
  reward: string | null;
  reelPool: string[];
  isChampionDrop: boolean;
  tier: TeamTagTier;
} {
  const { availableChampions, availableRegular, tiChampions, regularTeams } =
    getRewardPools(unlockedTags);

  if (source === 'daily_task') {
    if (availableChampions.length > 0) {
      const reward = availableChampions[Math.floor(Math.random() * availableChampions.length)];
      const reelPool = Array.from(
        new Set([reward, ...availableChampions, ...tiChampions.slice(0, 6)])
      );
      return {
        reward,
        reelPool,
        isChampionDrop: true,
        tier: getTeamTagTier(reward),
      };
    }
    if (availableRegular.length > 0) {
      const reward = availableRegular[Math.floor(Math.random() * availableRegular.length)];
      const reelPool = Array.from(new Set([reward, ...availableRegular.slice(0, 8)]));
      return {
        reward,
        reelPool,
        isChampionDrop: isTiChampionTeam(reward),
        tier: getTeamTagTier(reward),
      };
    }
    return { reward: null, reelPool: [], isChampionDrop: false, tier: 'silver' };
  }

  if (source === 'daily_no_task') {
    const weighted: { team: string; isChamp: boolean; weight: number }[] = [
      ...availableChampions.map((team) => ({ team, isChamp: true, weight: 1 })),
      ...availableRegular.map((team) => ({ team, isChamp: false, weight: 4 })),
    ];

    if (weighted.length === 0) {
      return { reward: null, reelPool: [], isChampionDrop: false, tier: 'silver' };
    }

    const totalWeight = weighted.reduce((acc, item) => acc + item.weight, 0);
    let roll = Math.random() * totalWeight;
    let chosen = weighted[weighted.length - 1];

    for (const item of weighted) {
      roll -= item.weight;
      if (roll <= 0) {
        chosen = item;
        break;
      }
    }

    const reelPool = Array.from(
      new Set([
        chosen.team,
        ...availableRegular.slice(0, 6),
        ...availableChampions.slice(0, 4),
        ...regularTeams.slice(0, 4),
      ])
    );

    return {
      reward: chosen.team,
      reelPool,
      isChampionDrop: chosen.isChamp,
      tier: getTeamTagTier(chosen.team),
    };
  }

  if (availableRegular.length === 0) {
    return { reward: null, reelPool: [], isChampionDrop: false, tier: 'silver' };
  }

  const reward = availableRegular[Math.floor(Math.random() * availableRegular.length)];
  const reelPool = Array.from(
    new Set([reward, ...availableRegular.slice(0, 8), ...regularTeams.slice(0, 6)])
  );

  return {
    reward,
    reelPool,
    isChampionDrop: false,
    tier: getTeamTagTier(reward),
  };
}