import { useEffect, useState, useCallback, useRef } from 'react';
import type { TournamentResult, GameMode, MatchSpeed, Roster, Player, Position } from '../types';
import { trackMatch, getProfile, grantTeamTagReward } from '../utils/storage';
import { ALL_ACHIEVEMENTS } from '../utils/achievements';
import {
  normalizePlacement,
  formatTeamLabel,
  getOrderedPositions,
  getRatingForPosition,
  isPrimaryPosition,
} from '../utils/draft';
import { pickTeamReward, type RewardCaseSource, type TeamTagTier } from '../utils/teamRewards';
import TacticLabel from './TacticBadge';
import AchievementToast, { type UnlockedAchievementToastItem } from './AchievementToast';
import TeamRewardCase from './TeamRewardCase';

const LEGACY_ROUND_MAP: Record<string, string> = {
  'Верхняя сетка: Четвертьфинал': 'Upper Bracket: Quarterfinal',
  'Верхняя сетка: Полуфинал': 'Upper Bracket: Semifinal',
  'Верхняя сетка: Финал': 'Upper Bracket: Final',
  'Нижняя сетка: Раунд 1': 'Lower Bracket: Round 1',
  'Нижняя сетка: Раунд 2': 'Lower Bracket: Round 2',
  'Нижняя сетка: Финал': 'Lower Bracket: Final',
  'Гранд-финал': 'Grand Final',
};

function DraftedRosterCard({
  roster,
  avgRating,
  hideRatings,
}: {
  roster?: Roster;
  avgRating: number;
  hideRatings: boolean;
}) {
  if (!roster) return null;

  const slots = ([1, 2, 3, 4, 5] as Position[]).map((pos) => {
    const rawSlot = Array.isArray(roster)
      ? roster[pos - 1]
      : (roster as Record<number, unknown>)[pos];

    if (!rawSlot) {
      return {
        pos,
        nickname: '—',
        subLabel: '',
        ratingLabel: '',
        isOffRole: false,
      };
    }

    const candidate =
      typeof rawSlot === 'object' && rawSlot !== null && 'player' in rawSlot
        ? (rawSlot as { player?: Record<string, unknown> }).player
        : (rawSlot as Record<string, unknown>);

    const nickname =
      (typeof candidate?.nickname === 'string' && candidate.nickname) ||
      (typeof candidate?.name === 'string' && candidate.name) ||
      (typeof rawSlot === 'string' && rawSlot) ||
      '—';

    const team = typeof candidate?.team === 'string' ? candidate.team : '';
    const year = typeof candidate?.year === 'number' ? candidate.year : undefined;
    const subLabel =
      team && year !== undefined
        ? formatTeamLabel(team, year)
        : team || (year !== undefined ? String(year) : '');

    const hasPositions = Array.isArray(candidate?.positions) && candidate.positions.length > 0;
    const hasRating = typeof candidate?.rating === 'number';

    let ratingLabel = '';
    let isOffRole = false;

    if (hasRating) {
      if (hideRatings) {
        ratingLabel = '?';
      } else if (hasPositions) {
        const asPlayer = candidate as unknown as Player;
        const posRating = getRatingForPosition(asPlayer, pos);
        isOffRole = !isPrimaryPosition(asPlayer, pos);
        const primaryPos = getOrderedPositions(asPlayer)[0];
        ratingLabel = isOffRole
          ? `${posRating} (P${primaryPos})`
          : `${posRating}`;
      } else {
        ratingLabel = `${candidate.rating as number}`;
      }
    }

    return {
      pos,
      nickname,
      subLabel,
      ratingLabel,
      isOffRole,
    };
  });

  return (
    <div className="bg-ti9-panel/95 p-3.5 rounded-2xl border border-ti9-accent/25 shadow-md">
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[11px] font-extrabold uppercase tracking-widest text-ti9-accent">
          Your Drafted Roster
        </span>
        {avgRating > 0 && (
          <span className="text-[11px] font-mono font-bold text-ti9-teal">
            Avg OVR: {hideRatings ? '?' : Math.round(avgRating)}
          </span>
        )}
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {slots.map((slot) => (
          <div
            key={slot.pos}
            title={
              [slot.nickname, slot.subLabel, slot.ratingLabel]
                .filter(Boolean)
                .join(' · ')
            }
            className={`p-2 rounded-xl border text-center min-w-0 ${
              slot.isOffRole
                ? 'bg-ti9-dark/80 border-amber-400/25'
                : 'bg-ti9-dark/80 border-white/5'
            }`}
          >
            <div className="text-[9px] font-mono font-bold text-ti9-teal mb-1">
              POS {slot.pos}
            </div>
            <div className="font-bold text-xs text-white truncate">{slot.nickname}</div>
            {slot.ratingLabel && (
              <div
                className={`text-[10px] font-mono font-bold mt-0.5 truncate ${
                  hideRatings
                    ? 'text-purple-400'
                    : slot.isOffRole
                    ? 'text-amber-300'
                    : 'text-ti9-teal'
                }`}
              >
                {slot.ratingLabel}
              </div>
            )}
            {slot.subLabel && (
              <div className="text-[9px] text-slate-400 truncate mt-0.5">{slot.subLabel}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ResultScreen({
  result,
  roster,
  onRestart,
  speed,
  mode,
  avgRating = 0,
  savedBudget = 0,
  dailyTaskCompleted = false,
}: {
  result: TournamentResult;
  roster?: Roster;
  onRestart: () => void;
  speed: MatchSpeed;
  mode: GameMode;
  avgRating?: number;
  savedBudget?: number;
  dailyTaskCompleted?: boolean;
}) {
  const [matchIdx, setMatchIdx] = useState(0);
  const [mapCount, setMapCount] = useState(0);
  const [isFinished, setIsFinished] = useState(false);
  const [expandedMatches, setExpandedMatches] = useState<Set<number>>(new Set());
  const [toastQueue, setToastQueue] = useState<UnlockedAchievementToastItem[]>([]);
  const [rewardCase, setRewardCase] = useState<{
    source: RewardCaseSource;
    reward: string | null;
    reelPool: string[];
    isChampionDrop: boolean;
    tier: TeamTagTier;
  } | null>(null);

  const processedResultRef = useRef(false);

  const handleDismissToast = useCallback(() => {
    setToastQueue((prev) => prev.slice(1));
  }, []);

  useEffect(() => {
    if (!isFinished || mode === 'free' || processedResultRef.current) return;
    processedResultRef.current = true;

    const newlyUnlockedIds = trackMatch(result, mode, avgRating, savedBudget);
    if (newlyUnlockedIds.length > 0) {
      const items: UnlockedAchievementToastItem[] = newlyUnlockedIds
        .map((id) => ALL_ACHIEVEMENTS.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a))
        .map((a) => ({
          id: a.id,
          title: a.title,
          icon: a.icon,
        }));

      if (items.length > 0) {
        setToastQueue((prev) => [...prev, ...items]);
      }
    }

    if (result.champion) {
      const profile = getProfile();
      const source: RewardCaseSource =
        mode === 'daily'
          ? dailyTaskCompleted
            ? 'daily_task'
            : 'daily_no_task'
          : 'other_mode';

      const picked = pickTeamReward(source, profile.unlockedTeamTags || []);
      if (picked.reward) {
        void grantTeamTagReward(picked.reward, false);
      }
      setRewardCase({ source, ...picked });
    }
  }, [isFinished, result, mode, avgRating, savedBudget, dailyTaskCompleted]);

  useEffect(() => {
    if (isFinished) return;
    if (matchIdx >= result.matches.length) {
      setIsFinished(true);
      return;
    }

    const currentMatch = result.matches[matchIdx];
    const delay = speed === 'super' ? 150 : speed === 'fast' ? 600 : 1500;

    const timer = setTimeout(() => {
      if (mapCount < currentMatch.maps.length) {
        setMapCount((prev) => prev + 1);
      } else if (matchIdx === result.matches.length - 1) {
        setIsFinished(true);
      } else {
        setMatchIdx((prev) => prev + 1);
        setMapCount(0);
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [matchIdx, mapCount, isFinished, result.matches, speed]);

  const toggleMatch = (index: number) => {
    setExpandedMatches((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const getScore = (match: TournamentResult['matches'][0], currentMapIdx: number) => {
    const playedMaps = match.maps.slice(0, currentMapIdx);
    const myScore = playedMaps.filter((m) => m.won).length;
    return { myScore, oppScore: playedMaps.length - myScore };
  };

  const handleSkip = () => {
    if (result.matches.length === 0) {
      setIsFinished(true);
      return;
    }
    const lastIdx = result.matches.length - 1;
    setMatchIdx(lastIdx);
    setMapCount(result.matches[lastIdx].maps.length);
    setIsFinished(true);
  };

  const placementLabel = normalizePlacement(result.placement);
  const hideRatings = mode === 'memory' || mode === 'daily';

  return (
    <div className="space-y-4 pb-6">
      <div
        className={`sticky top-2 z-20 rounded-2xl p-5 text-center transition-all duration-500 relative overflow-hidden border shadow-[0_10px_30px_rgba(0,0,0,0.55)] backdrop-blur-md ${
          isFinished && result.champion
            ? 'bg-gradient-to-br from-amber-300 via-ti9-accent to-amber-500 text-ti9-dark border-amber-200'
            : isFinished
            ? 'bg-gradient-to-b from-ti9-panel to-ti9-dark/95 text-ti9-light border-ti9-accent/50'
            : 'bg-ti9-panel/95 text-ti9-light border-ti9-accent/30'
        }`}
      >
        {!result.champion && (
          <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-32 bg-ti9-accent/15 blur-3xl rounded-full" />
        )}

        <div className="relative flex items-center justify-between mb-2">
          <span
            className={`text-[10px] px-2.5 py-0.5 rounded-full font-extrabold uppercase tracking-widest ${
              isFinished && result.champion
                ? 'bg-black/15 text-ti9-dark'
                : 'bg-ti9-teal/15 text-ti9-teal border border-ti9-teal/30'
            }`}
          >
            {isFinished ? 'Tournament Result' : 'Live Simulation'}
          </span>

          <span
            className={`text-[10px] px-2.5 py-0.5 rounded-full font-extrabold uppercase tracking-wider ${
              isFinished && result.champion
                ? 'bg-black/15 text-ti9-dark'
                : 'bg-ti9-dark/80 text-ti9-accent border border-ti9-accent/30'
            }`}
          >
            <TacticLabel tactic={result.tactic} iconClass="w-3 h-3" />
          </span>
        </div>

        <div className="relative">
          <div
            className={`text-3xl md:text-4xl font-black tracking-tight leading-tight ${
              isFinished && !result.champion
                ? 'text-transparent bg-clip-text bg-gradient-to-r from-white via-amber-100 to-ti9-accent'
                : ''
            }`}
          >
            {isFinished ? (
              <>
                {result.champion && (
                  <svg
                    className="w-[1.12em] h-[1.12em] inline-block align-[-0.18em] mr-2 text-ti9-dark"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path
                      d="M4.2 11.4C4.2 6.3 7.7 2.8 12 2.8C16.3 2.8 19.8 6.3 19.8 11.4C21.3 11.7 21.8 13.3 20.6 14.5C19.4 15.7 17.6 16.5 16.1 19.8C15.5 21 13.9 21.4 12 21.4C10.1 21.4 8.5 21 7.9 19.8C6.4 16.5 4.6 15.7 3.4 14.5C2.2 13.3 2.7 11.7 4.2 11.4Z"
                      fill="currentColor"
                      fillOpacity="0.14"
                      strokeWidth="1.8"
                    />
                    <path
                      d="M12 5.2C9.6 5.2 8.2 7.1 8.8 9.2C9.5 11.5 14.5 12.5 15.2 14.8C15.8 16.9 14.4 18.8 12 18.8"
                      strokeWidth="1.45"
                    />
                    <circle cx="5.2" cy="13.2" r="0.95" fill="currentColor" stroke="none" />
                    <circle cx="18.8" cy="13.2" r="0.95" fill="currentColor" stroke="none" />
                    <circle cx="9.6" cy="19.1" r="0.9" fill="currentColor" stroke="none" />
                    <circle cx="14.4" cy="19.1" r="0.9" fill="currentColor" stroke="none" />
                    <circle
                      cx="12"
                      cy="12"
                      r="2.6"
                      fill="currentColor"
                      fillOpacity="0.25"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M12 8.2V9.1M12 14.9V15.8M8.2 12H9.1M14.9 12H15.8M9.3 9.3L9.95 9.95M14.05 14.05L14.7 14.7M14.7 9.3L14.05 9.95M9.95 14.05L9.3 14.7"
                      strokeWidth="1.35"
                    />
                  </svg>
                )}
                {placementLabel}
              </>
            ) : (
              <span className="animate-pulse">Simulating Bracket...</span>
            )}
          </div>

          {!isFinished && (
            <div className="text-xs md:text-sm font-bold uppercase tracking-widest mt-1 text-ti9-teal/90">
              Match {Math.min(matchIdx + 1, result.matches.length)} of {result.matches.length}
            </div>
          )}
        </div>
      </div>

      {isFinished && (
        <DraftedRosterCard
          roster={roster}
          avgRating={avgRating}
          hideRatings={hideRatings}
        />
      )}

      {isFinished && rewardCase && (
        <TeamRewardCase
          source={rewardCase.source}
          reward={rewardCase.reward}
          reelPool={rewardCase.reelPool}
          isChampionDrop={rewardCase.isChampionDrop}
          tier={rewardCase.tier}
          onClaimed={async (tag) => {
            await grantTeamTagReward(tag, true);
          }}
        />
      )}

      <div className="space-y-2.5">
        {result.matches.map((m, index) => {
          if (index > matchIdx) return null;

          const isCurrent = index === matchIdx;
          const showMaps = isCurrent ? mapCount : m.maps.length;
          const { myScore, oppScore } = getScore(m, showMaps);
          const matchEnded = isCurrent ? mapCount === m.maps.length : true;
          const playedMaps = m.maps.slice(0, showMaps);

          const isExpanded = !matchEnded || expandedMatches.has(index);

          const bracketBadge =
            m.bracket === 'upper'
              ? { label: 'UPPER', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/30' }
              : m.bracket === 'lower'
              ? { label: 'LOWER', cls: 'bg-orange-500/20 text-orange-300 border-orange-400/30' }
              : { label: 'GRAND FINAL', cls: 'bg-ti9-accent/20 text-ti9-accent border-ti9-accent/40' };

          const cardBorder = !matchEnded
            ? 'bg-ti9-panel border-ti9-accent/60 shadow-[0_0_20px_rgba(212,175,55,0.12)]'
            : m.won
            ? 'bg-emerald-950/25 border-emerald-500/30 hover:border-emerald-400/50'
            : 'bg-rose-950/25 border-rose-500/30 hover:border-rose-400/50';

          return (
            <div
              key={index}
              className={`rounded-xl border transition-all duration-300 overflow-hidden ${cardBorder}`}
            >
              <div
                onClick={() => matchEnded && toggleMatch(index)}
                className={`p-3.5 flex items-center justify-between gap-3 ${
                  matchEnded ? 'cursor-pointer select-none' : ''
                }`}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={`text-[9px] font-extrabold tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${bracketBadge.cls}`}
                    >
                      {bracketBadge.label}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-400 truncate">
                      {LEGACY_ROUND_MAP[m.round] || m.round}
                    </span>
                  </div>

                  <div className="flex items-baseline gap-2">
                    <span className="font-extrabold text-base text-white truncate">
                      {m.opponent}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      OVR {m.opponentAvgRating}
                    </span>
                  </div>

                  {!matchEnded && isCurrent && (
                    <div className="text-xs font-semibold text-ti9-teal mt-1 animate-pulse">
                      Playing map {mapCount + 1}...
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div
                    className={`font-mono text-xl md:text-2xl font-black px-2.5 py-1 rounded-lg bg-ti9-dark/70 border border-white/5 ${
                      matchEnded
                        ? m.won
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                        : 'text-ti9-accent'
                    }`}
                  >
                    {myScore} : {oppScore}
                  </div>

                  {matchEnded && (
                    <span
                      className={`text-xs text-slate-400 transition-transform duration-200 ${
                        isExpanded ? 'rotate-180' : 'rotate-0'
                      }`}
                    >
                      ▼
                    </span>
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="px-3.5 pb-3.5 pt-2.5 border-t border-white/10 bg-ti9-dark/35 space-y-2">
                  {playedMaps.length === 0 ? (
                    <div className="text-xs text-slate-400 italic">Drafting heroes...</div>
                  ) : (
                    playedMaps.map((map, i) => {
                      const isPositiveEvent = Boolean(map.shift && map.shift > 0);
                      const isNegativeEvent = Boolean(map.shift && map.shift < 0);
                      const isComebackDespiteEvent = map.won && isNegativeEvent;

                      return (
                        <div key={i} className="text-xs flex items-center gap-2.5">
                          <span
                            className={`w-24 inline-flex items-center justify-center font-mono font-bold py-0.5 rounded text-[10px] shrink-0 ${
                              map.won
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                            }`}
                          >
                            MAP {i + 1} · {map.won ? 'WIN' : 'LOSS'}
                          </span>

                          {map.event ? (
                            <span
                              className={`font-semibold truncate ${
                                isPositiveEvent ? 'text-emerald-300' : 'text-rose-300'
                              }`}
                              title={map.event}
                            >
                              {map.event}
                              {isComebackDespiteEvent && (
                                <span className="ml-1.5 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300">
                                  Comeback!
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic truncate">
                              Clean execution, no major swings.
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}

                  {matchEnded && !m.won && index !== result.matches.length - 1 && m.bracket === 'upper' && (
                    <div className="pt-1.5 text-xs text-orange-400 font-bold flex items-center gap-1">
                      <span>⬇</span>
                      <span>Dropped to Lower Bracket</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        {!isFinished && (
          <button
            type="button"
            onClick={handleSkip}
            className="flex-1 bg-ti9-panel hover:bg-slate-700 rounded-xl py-3.5 font-bold border border-ti9-accent/30 transition"
          >
            <span>Skip</span>
            <svg
              className="w-[1.15em] h-[1.15em] inline-block align-[-0.2em] ml-1.5 text-ti9-accent"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <polygon points="3.5 6.5 11.5 12 3.5 17.5" />
              <polygon points="12.5 6.5 20.5 12 12.5 17.5" />
            </svg>
          </button>
        )}

        <button
          onClick={onRestart}
          disabled={!isFinished}
          className="flex-1 bg-ti9-accent text-ti9-dark hover:bg-amber-400 disabled:opacity-30 disabled:cursor-not-allowed rounded-xl py-3.5 font-extrabold text-base transition shadow-[0_0_20px_rgba(212,175,55,0.3)]"
        >
          {isFinished ? 'Play Again' : 'Tournament in progress...'}
        </button>
      </div>

      <AchievementToast
        achievement={toastQueue[0] ?? null}
        onDismiss={handleDismissToast}
      />
    </div>
  );
}