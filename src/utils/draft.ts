import type { Player, Position, Roster, TeamOption } from '../types';
import raw from '../data/players.json';

export const ALL_PLAYERS = raw as Player[];

const SECONDARY_POSITION_PENALTIES = [0, -4, -7] as const;
const MIN_EFFECTIVE_RATING = 60;

export function getPrimaryPosition(p: Player): Position | undefined {
  return p.positions[0];
}

export function getOrderedPositions(p: Player): Position[] {
  const seen = new Set<Position>();
  const ordered: Position[] = [];
  for (const pos of p.positions) {
    if (!seen.has(pos)) {
      seen.add(pos);
      ordered.push(pos);
    }
  }
  return ordered;
}

export function getPositionIndex(p: Player, pos: Position): number {
  return getOrderedPositions(p).indexOf(pos);
}

export function isPrimaryPosition(p: Player, pos: Position): boolean {
  return getPositionIndex(p, pos) === 0;
}

export function getRatingForPosition(p: Player, pos?: Position): number {
  if (pos === undefined) return p.rating;
  const idx = getPositionIndex(p, pos);
  if (idx <= 0) return p.rating;
  const penalty = SECONDARY_POSITION_PENALTIES[idx] ?? -7;
  return Math.max(MIN_EFFECTIVE_RATING, p.rating + penalty);
}

export function formatTiEdition(year: number): string {
  return `TI${year === 2011 ? '1' : year - 2010}`;
}

export function formatTeamLabel(team: string, year: number): string {
  return `${team} (${formatTiEdition(year)})`;
}

export function getTodayDateStr(): string {
  return new Date().toISOString().split('T')[0];
}

export function getYesterdayDateStr(): string {
  return new Date(Date.now() - 86400000).toISOString().split('T')[0];
}

export const ALL_TEAMS: TeamOption[] = (() => {
  const seen = new Set<string>();
  const result: TeamOption[] = [];
  for (const p of ALL_PLAYERS) {
    const key = `${p.team}|${p.year}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ team: p.team, year: p.year });
    }
  }
  return result;
})();

export function emptyRoster(): Roster {
  return { 1: null, 2: null, 3: null, 4: null, 5: null };
}

export function countFilled(roster: Roster): number {
  return Object.values(roster).filter(Boolean).length;
}

export function getAverageRating(roster: Roster): number {
  const entries = (Object.entries(roster) as [string, Player | null][]).filter(
    (entry): entry is [string, Player] => entry[1] !== null
  );
  if (entries.length === 0) return 0;

  const total = entries.reduce((sum, [posKey, player]) => {
    const pos = Number(posKey) as Position;
    return sum + getRatingForPosition(player, pos);
  }, 0);

  return Math.round(total / entries.length);
}

export function getPlayerCost(p: Player): number {
  return Number(p.price) || 150;
}

export function isAlreadyDrafted(p: Player, roster: Roster): boolean {
  return Object.values(roster).some(
    (x) => x?.nickname.toLowerCase() === p.nickname.toLowerCase()
  );
}

export function getAvailableSlots(p: Player, roster: Roster): Position[] {
  return getOrderedPositions(p).filter((pos) => roster[pos] === null);
}

export function canPickPlayer(
  p: Player,
  roster: Roster,
  remainingBudget?: number
): boolean {
  if (isAlreadyDrafted(p, roster)) return false;
  if (getAvailableSlots(p, roster).length === 0) return false;
  if (remainingBudget !== undefined && getPlayerCost(p) > remainingBudget) {
    return false;
  }
  return true;
}

export function selectPlayer(p: Player, roster: Roster, pos: Position): Roster {
  return { ...roster, [pos]: p };
}

export function playersOfTeam(team: string, year: number): Player[] {
  return ALL_PLAYERS.filter((p) => p.team === team && p.year === year);
}

// Retroactive normalization for legacy Russian placement records in Firebase/localStorage
const LEGACY_PLACEMENT_MAP: Record<string, string> = {
  'чемпион': 'Champion',
  'финалист': 'Finalist',
  'топ-3': 'Top 3',
  'топ-4': 'Top 4',
  'топ-6': 'Top 6',
  'топ-8': 'Top 8',
};

export function normalizePlacement(rawPlacement: string): string {
  const key = rawPlacement.trim().toLowerCase();
  return LEGACY_PLACEMENT_MAP[key] || rawPlacement.trim();
}

export function getPlacementRank(rawPlacement: string): number {
  const normalized = normalizePlacement(rawPlacement).toLowerCase();
  if (normalized === 'champion') return 1;
  if (normalized === 'finalist') return 2;
  if (normalized === 'top 3') return 3;
  if (normalized === 'top 4') return 4;
  if (normalized === 'top 6') return 5;
  if (normalized === 'top 8') return 6;
  return 99;
}