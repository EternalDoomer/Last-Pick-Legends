import { useEffect, useState } from 'react';
import { getTeamTagTier, type RewardCaseSource, type TeamTagTier } from '../utils/teamRewards';

interface TeamRewardCaseProps {
  source: RewardCaseSource;
  reward: string | null;
  reelPool: string[];
  isChampionDrop: boolean;
  tier: TeamTagTier;
  onClaimed: (teamTag: string) => void;
}

const TAG_TIER_STYLES: Record<
  TeamTagTier,
  {
    badge: string;
    label: string;
    tagText: string;
  }
> = {
  diamond: {
    badge: 'border-cyan-300/60 bg-cyan-950/45 text-cyan-200',
    label: 'DIAMOND · TI CHAMPION',
    tagText: 'text-cyan-200 drop-shadow-[0_0_10px_rgba(103,232,249,0.35)]',
  },
  gold: {
    badge: 'border-ti9-accent/60 bg-ti9-accent/15 text-ti9-accent',
    label: 'GOLD · LEGENDARY',
    tagText: 'text-ti9-accent',
  },
  silver: {
    badge: 'border-slate-300/40 bg-slate-800/60 text-slate-200',
    label: 'SILVER · TEAM',
    tagText: 'text-slate-100',
  },
};

export default function TeamRewardCase({
  source,
  reward,
  reelPool,
  isChampionDrop,
  tier,
  onClaimed,
}: TeamRewardCaseProps) {
  const [phase, setPhase] = useState<'idle' | 'spinning' | 'finished'>(reward ? 'idle' : 'finished');
  const [displayTeam, setDisplayTeam] = useState<string>(reelPool[0] || reward || '???');
  const [claimed, setClaimed] = useState(false);

  useEffect(() => {
    setDisplayTeam(reelPool[0] || reward || '???');
    setClaimed(false);
    setPhase(reward ? 'idle' : 'finished');
  }, [reward, reelPool]);

  useEffect(() => {
    if (phase !== 'spinning' || !reward) return;

    const pool = reelPool.length > 0 ? reelPool : [reward];
    let idx = pool.findIndex((t) => t === displayTeam);
    if (idx < 0) idx = 0;

    let step = 0;
    const totalSteps = 22;
    let cancelled = false;
    let timeoutId: number | undefined;

    const runStep = () => {
      if (cancelled) return;

      if (step >= totalSteps) {
        setDisplayTeam(reward);
        setPhase('finished');
        return;
      }

      idx = (idx + 1) % pool.length;
      setDisplayTeam(pool[idx]);
      step += 1;

      const progress = step / totalSteps;
      const delay = Math.round(55 + Math.pow(progress, 2.2) * 165);
      timeoutId = window.setTimeout(runStep, delay);
    };

    timeoutId = window.setTimeout(runStep, 55);

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [phase, reward, reelPool]);

  const handleStartSpin = () => {
    if (!reward || phase !== 'idle') return;
    setPhase('spinning');
  };

  const sourceLabel =
    source === 'daily_task'
      ? 'Reward Case · Daily + Task'
      : source === 'daily_no_task'
      ? 'Reward Case · Daily Challenge'
      : 'Team Tag Drop · Victory Reward';

  if (!reward) {
    return (
      <div className="bg-ti9-panel/95 border border-ti9-accent/35 rounded-2xl p-4 text-center">
        <div className="text-[11px] font-extrabold uppercase tracking-widest text-ti9-accent mb-1">
          {sourceLabel}
        </div>
        <div className="text-sm font-semibold text-slate-300">
          All available team tags from this pool have already been unlocked!
        </div>
      </div>
    );
  }

  const activeTier = phase === 'finished' ? tier : getTeamTagTier(displayTeam);
  const tierStyle = TAG_TIER_STYLES[activeTier];
  const centerLabel =
    phase === 'idle'
      ? 'Victory Case Ready'
      : phase === 'spinning'
      ? 'Spinning teams...'
      : 'Unlocked Team Tag';

  return (
    <div className="bg-gradient-to-b from-ti9-panel via-ti9-panel to-ti9-dark/95 border border-ti9-accent/60 rounded-2xl p-4 shadow-[0_10px_30px_rgba(0,0,0,0.45)]">
      <div className="flex items-center justify-between gap-2 mb-3 min-h-[22px]">
        <span className="text-[10px] font-extrabold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-ti9-accent/15 text-ti9-accent border border-ti9-accent/30">
          {sourceLabel}
        </span>
        {phase === 'finished' && (
          <span
            className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border shrink-0 ${tierStyle.badge}`}
          >
            {tierStyle.label}
          </span>
        )}
      </div>

      <div className="bg-ti9-dark/90 border border-white/10 rounded-xl py-4 px-3 text-center mb-3 min-h-[86px] flex flex-col items-center justify-center">
        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">
          {centerLabel}
        </div>
        <div
          className={`text-xl sm:text-2xl font-black tracking-tight leading-tight max-w-full break-words ${
            phase === 'spinning'
              ? 'text-ti9-teal'
              : phase === 'idle'
              ? 'text-white/80'
              : tierStyle.tagText
          }`}
        >
          {phase === 'idle' ? '[?]' : `[${displayTeam}]`}
        </div>
        <div className="min-h-[16px] mt-1 flex items-center justify-center">
          {phase === 'finished' && isChampionDrop && (
            <span className="text-[10px] font-bold text-cyan-300/90">
              Aegis winner tag unlocked
            </span>
          )}
        </div>
      </div>

      {phase === 'idle' && (
        <button
          type="button"
          onClick={handleStartSpin}
          className="w-full py-2.5 rounded-xl font-extrabold text-xs uppercase tracking-wider transition bg-ti9-accent text-ti9-dark hover:bg-amber-400 shadow-[0_0_18px_rgba(212,175,55,0.25)]"
        >
          Spin Case
        </button>
      )}

      {phase === 'finished' && (
        <button
          type="button"
          disabled={claimed}
          onClick={() => {
            setClaimed(true);
            onClaimed(reward);
          }}
          className="w-full py-2.5 rounded-xl font-extrabold text-xs uppercase tracking-wider transition bg-ti9-accent text-ti9-dark hover:bg-amber-400 disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:border disabled:border-emerald-400/40"
        >
          {claimed ? `Equipped [${reward}]` : `Equip [${reward}] to Profile`}
        </button>
      )}
    </div>
  );
}