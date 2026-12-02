import { useState, useCallback, useRef } from 'react';
import type { Player } from '../types';
import { ALL_PLAYERS, formatTiEdition } from '../utils/draft';
import { getTeamTagTier, type TeamTagTier } from '../utils/teamRewards';
import { getProfile, grantTeamTagReward, recordDuelProgress } from '../utils/storage';
import { ALL_ACHIEVEMENTS, type Achievement } from '../utils/achievements';
import TeamRewardCase from './TeamRewardCase';
import AchievementToast from './AchievementToast';

const TARGET_STREAK = 7;

const SILVER_GOLD_TEAM_POOL: string[] = Array.from(
  new Set(ALL_PLAYERS.map((p) => p.team))
).filter((team) => {
  const tier = getTeamTagTier(team);
  return tier === 'silver' || tier === 'gold';
});

function pickDuelPair(usedIds: Set<string>): [Player, Player] | null {
  const candidates = ALL_PLAYERS.filter((p) => typeof p.rating === 'number' && !usedIds.has(p.id));
  const pool =
    candidates.length >= 2 ? candidates : ALL_PLAYERS.filter((p) => typeof p.rating === 'number');
  if (pool.length < 2) return null;

  const first = pool[Math.floor(Math.random() * pool.length)];

  const closeMatches = pool.filter(
    (p) =>
      p.id !== first.id &&
      Math.abs(p.rating - first.rating) >= 1 &&
      Math.abs(p.rating - first.rating) <= 7
  );

  const fallbackMatches = pool.filter((p) => p.id !== first.id && p.rating !== first.rating);
  const secondPool = closeMatches.length > 0 ? closeMatches : fallbackMatches;

  if (secondPool.length === 0) return null;
  const second = secondPool[Math.floor(Math.random() * secondPool.length)];

  return Math.random() < 0.5 ? [first, second] : [second, first];
}

function pickSilverOrGoldTag(unlockedTags: string[]): {
  reward: string | null;
  reelPool: string[];
  tier: TeamTagTier;
} {
  const unlockedSet = new Set(unlockedTags);
  const available = SILVER_GOLD_TEAM_POOL.filter((tag) => !unlockedSet.has(tag));
  const source = available.length > 0 ? available : SILVER_GOLD_TEAM_POOL;

  if (source.length === 0) {
    return { reward: null, reelPool: SILVER_GOLD_TEAM_POOL, tier: 'silver' };
  }

  const golds = source.filter((t) => getTeamTagTier(t) === 'gold');
  const silvers = source.filter((t) => getTeamTagTier(t) === 'silver');

  let chosenPool = source;
  if (golds.length > 0 && silvers.length > 0) {
    chosenPool = Math.random() < 0.35 ? golds : silvers;
  }

  const reward = chosenPool[Math.floor(Math.random() * chosenPool.length)];
  const tier = getTeamTagTier(reward);

  return {
    reward,
    reelPool: SILVER_GOLD_TEAM_POOL.length > 0 ? SILVER_GOLD_TEAM_POOL : [reward],
    tier,
  };
}

export default function RatingDuel({ onBack }: { onBack: () => void }) {
  const usedIdsRef = useRef<Set<string>>(new Set());

  const [pair, setPair] = useState<[Player, Player] | null>(() => {
    const initial = pickDuelPair(usedIdsRef.current);
    if (initial) {
      usedIdsRef.current.add(initial[0].id);
      usedIdsRef.current.add(initial[1].id);
    }
    return initial;
  });

  const [streak, setStreak] = useState(0);
  const [pickedIndex, setPickedIndex] = useState<0 | 1 | null>(null);
  const [roundOutcome, setRoundOutcome] = useState<'win' | 'lose' | null>(null);
  const [unlockedToast, setUnlockedToast] = useState<Achievement | null>(null);
  const [caseDrop, setCaseDrop] = useState<{
    reward: string | null;
    reelPool: string[];
    tier: TeamTagTier;
  } | null>(null);

  const showFirstUnlockedToast = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const found = ALL_ACHIEVEMENTS.find((a) => a.id === ids[0]);
    if (found) setUnlockedToast(found);
  }, []);

  const startNewRun = useCallback(() => {
    usedIdsRef.current.clear();
    const nextPair = pickDuelPair(usedIdsRef.current);
    if (nextPair) {
      usedIdsRef.current.add(nextPair[0].id);
      usedIdsRef.current.add(nextPair[1].id);
    }
    setPair(nextPair);
    setStreak(0);
    setPickedIndex(null);
    setRoundOutcome(null);
    setCaseDrop(null);
  }, []);

  const handlePick = (idx: 0 | 1) => {
    if (!pair || pickedIndex !== null || roundOutcome !== null) return;

    const [a, b] = pair;
    const chosen = idx === 0 ? a : b;
    const other = idx === 0 ? b : a;
    const isCorrect = chosen.rating >= other.rating;

    setPickedIndex(idx);

    if (!isCorrect) {
      setRoundOutcome('lose');
      void recordDuelProgress(streak, false, false).then(({ newlyUnlockedIds }) => {
        showFirstUnlockedToast(newlyUnlockedIds);
      });
      return;
    }

    const nextStreak = streak + 1;
    setStreak(nextStreak);

    if (nextStreak >= TARGET_STREAK) {
      const profile = getProfile();
      const drop = pickSilverOrGoldTag(profile.unlockedTeamTags || []);
      const isGoldDrop = drop.tier === 'gold';

      if (drop.reward) {
        void grantTeamTagReward(drop.reward, false).then(() =>
          recordDuelProgress(nextStreak, true, isGoldDrop)
        ).then(({ newlyUnlockedIds }) => {
          showFirstUnlockedToast(newlyUnlockedIds);
        });
      } else {
        void recordDuelProgress(nextStreak, true, false).then(({ newlyUnlockedIds }) => {
          showFirstUnlockedToast(newlyUnlockedIds);
        });
      }

      setCaseDrop(drop);
      setRoundOutcome('win');
      return;
    }

    if (nextStreak >= 5) {
      void recordDuelProgress(nextStreak, false, false).then(({ newlyUnlockedIds }) => {
        showFirstUnlockedToast(newlyUnlockedIds);
      });
    }

    setTimeout(() => {
      if (usedIdsRef.current.size > ALL_PLAYERS.length - 10) {
        usedIdsRef.current.clear();
      }
      const nextPair = pickDuelPair(usedIdsRef.current);
      if (nextPair) {
        usedIdsRef.current.add(nextPair[0].id);
        usedIdsRef.current.add(nextPair[1].id);
      }
      setPair(nextPair);
      setPickedIndex(null);
      setRoundOutcome(null);
    }, 650);
  };

  return (
    <div className="min-h-screen bg-ti9-dark text-ti9-light p-4 flex flex-col">
      <button
        type="button"
        onClick={onBack}
        className="font-bold mb-4 text-ti9-accent hover:underline self-start"
      >
        ← Back
      </button>

      <div className="bg-ti9-panel border border-ti9-accent/35 rounded-2xl p-4 mb-4">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[10px] font-extrabold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-ti9-teal/15 text-ti9-teal border border-ti9-teal/30">
            Memory Warmup
          </span>
          <span className="text-xs font-mono font-extrabold text-ti9-accent">
            Streak: {streak} / {TARGET_STREAK}
          </span>
        </div>

        <h2 className="text-xl font-black text-white">Who Has Higher Rating?</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Pick {TARGET_STREAK} stronger players in a row to win a Silver/Gold Team Tag case.
        </p>

        <div className="grid grid-cols-7 gap-1.5 mt-3">
          {Array.from({ length: TARGET_STREAK }).map((_, i) => (
            <div
              key={i}
              className={`h-2 rounded-full transition-colors ${
                i < streak ? 'bg-ti9-accent' : 'bg-ti9-dark border border-white/10'
              }`}
            />
          ))}
        </div>
      </div>

      {/* UNIFIED CENTER STAGE — PREVENTS VERTICAL JUMPING BETWEEN STATES */}
      <div className="flex-1 flex flex-col justify-center">
        {roundOutcome === 'win' && caseDrop ? (
          <div className="space-y-4">
            <div className="bg-gradient-to-br from-amber-300 via-ti9-accent to-amber-500 text-ti9-dark rounded-2xl p-4 text-center font-black">
              <div className="text-xs uppercase tracking-widest opacity-80">Series Cleared</div>
              <div className="text-2xl mt-0.5">
                {TARGET_STREAK} / {TARGET_STREAK} Streak!
              </div>
            </div>

            <TeamRewardCase
              source="other_mode"
              reward={caseDrop.reward}
              reelPool={caseDrop.reelPool}
              isChampionDrop={false}
              tier={caseDrop.tier}
              onClaimed={async (tag) => {
                await grantTeamTagReward(tag, true);
              }}
            />

            <button
              type="button"
              onClick={startNewRun}
              className="w-full bg-ti9-panel hover:bg-ti9-panel/80 border border-ti9-accent/40 text-white rounded-xl py-3.5 font-extrabold text-sm transition"
            >
              Play Another Streak
            </button>
          </div>
        ) : (
          pair && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {pair.map((p, idx) => {
                  const revealed = pickedIndex !== null;
                  const isPicked = pickedIndex === idx;
                  const other = pair[idx === 0 ? 1 : 0];
                  const isStronger = p.rating >= other.rating;

                  let cardStyle =
                    'bg-ti9-panel hover:bg-[#221a36] border-ti9-accent/30 hover:border-ti9-accent';
                  if (revealed) {
                    if (roundOutcome === 'lose') {
                      if (isPicked) {
                        cardStyle = 'bg-rose-950/40 border-rose-500 ring-2 ring-rose-500/50';
                      } else if (isStronger) {
                        cardStyle = 'bg-emerald-950/35 border-emerald-400/80';
                      } else {
                        cardStyle = 'bg-ti9-panel/70 border-white/10';
                      }
                    } else if (isPicked) {
                      cardStyle = 'bg-emerald-950/40 border-emerald-400 ring-2 ring-emerald-400/60';
                    }
                  }

                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={revealed}
                      onClick={() => handlePick(idx as 0 | 1)}
                      className={`p-5 rounded-2xl border text-left transition-colors flex flex-col justify-between min-h-[150px] ${cardStyle}`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-ti9-dark text-ti9-accent border border-ti9-accent/20">
                            {p.positions.map((pos) => `POS ${pos}`).join(' · ')}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            {formatTiEdition(p.year)}
                          </span>
                        </div>

                        <div className="text-xl font-black text-white truncate">{p.nickname}</div>
                        <div className="text-xs text-slate-400 truncate mt-0.5">{p.team}</div>
                      </div>

                      <div className="mt-4 pt-2.5 border-t border-white/10 flex items-center justify-between">
                        <span className="text-[11px] uppercase tracking-wider font-bold text-slate-400">
                          Rating
                        </span>
                        <span
                          className={`font-mono font-black text-lg ${
                            revealed
                              ? isStronger
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                              : 'text-purple-400'
                          }`}
                        >
                          {revealed ? `OVR ${p.rating}` : '?'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* RESERVED FOOTER SLOT — KEEPS CARDS STATIONARY ON LOSS */}
              <div className="min-h-[84px] flex flex-col justify-center">
                {roundOutcome === 'lose' && (
                  <div className="space-y-2.5">
                    <div className="text-center text-xs font-extrabold uppercase tracking-wider text-rose-400">
                      Streak broken at {streak} / {TARGET_STREAK}
                    </div>
                    <button
                      type="button"
                      onClick={startNewRun}
                      className="w-full bg-ti9-accent text-ti9-dark hover:bg-amber-400 rounded-xl py-3.5 font-extrabold text-base transition shadow-[0_0_16px_rgba(212,175,55,0.3)]"
                    >
                      Try Again
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </div>

      {unlockedToast && (
        <AchievementToast
          achievement={unlockedToast}
          onDismiss={() => setUnlockedToast(null)}
        />
      )}
    </div>
  );
}