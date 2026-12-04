import { useState, useEffect } from 'react';
import { hasPlayedDailyToday, getLeaderboard, getProfile } from '../utils/storage';
import {
  getTodayTheme,
  getTodayTask,
  getThemeForDate,
  getTaskForDate,
  getRecentDailyDates,
} from '../utils/dailyThemes';
import {
  getTodayDateStr,
  getYesterdayDateStr,
  getPlacementRank,
  normalizePlacement,
} from '../utils/draft';

const TOP_N = 10;

export default function DailyChallenge({
  onStart,
  onBack,
}: {
  onStart: (practiceDate?: string) => void;
  onBack: () => void;
}) {
  const [playedToday, setPlayedToday] = useState(false);
  const [practiceDate, setPracticeDate] = useState<string | null>(null);
  const [pastModalOpen, setPastModalOpen] = useState(false);
  const [activeDate, setActiveDate] = useState<'today' | 'yesterday'>('today');
  const [activeTab, setActiveTab] = useState<'score' | 'power' | 'economy'>('score');

  const [leaderboard, setLeaderboard] = useState<
    { name: string; score: string; task: boolean; power: number; saved: number }[]
  >([]);
  const [loading, setLoading] = useState(true);

  const today = getTodayDateStr();
  const yesterday = getYesterdayDateStr();
  const recentDates = getRecentDailyDates(14);

  const isPractice = practiceDate !== null;
  const currentDate = practiceDate ?? (activeDate === 'today' ? today : yesterday);

  const theme = practiceDate ? getThemeForDate(practiceDate) : getTodayTheme();
  const task = practiceDate ? getTaskForDate(practiceDate, theme) : getTodayTask(theme);

  useEffect(() => {
    setPlayedToday(hasPlayedDailyToday());
  }, []);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    getLeaderboard(currentDate).then((data) => {
      if (isMounted) {
        setLeaderboard(data);
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [currentDate]);

  const sortedLeaderboard = [...leaderboard].sort((a, b) => {
    if (activeTab === 'score') return getPlacementRank(a.score) - getPlacementRank(b.score);
    if (activeTab === 'power') return b.power - a.power;
    if (activeTab === 'economy') return b.saved - a.saved;
    return 0;
  });

  const currentUsername = (getProfile().nickname || '').trim().toLowerCase();
  const currentPlayerIndex = currentUsername
    ? sortedLeaderboard.findIndex((e) => e.name.trim().toLowerCase() === currentUsername)
    : -1;
  const visibleEntries = sortedLeaderboard.slice(0, TOP_N);
  const currentPlayerEntry =
    currentPlayerIndex >= TOP_N ? sortedLeaderboard[currentPlayerIndex] : null;

  const formattedDate = (practiceDate ?? today).split('-').reverse().join('.');
  const isStartDisabled = !isPractice && playedToday;

  const formatShortDate = (dateStr: string) => {
    const [, m, d] = dateStr.split('-');
    return `${d}.${m}`;
  };

  const renderLeaderboardRow = (
    entry: { name: string; score: string; task: boolean; power: number; saved: number },
    rankIndex: number,
    isHighlighted = false
  ) => (
    <div
      key={`${entry.name}-${rankIndex}`}
      className={`flex justify-between items-center p-2 rounded text-sm ${
        isHighlighted
          ? 'bg-ti9-accent/15 border border-ti9-accent/40'
          : 'bg-ti9-dark/40'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-xs text-slate-500 w-6 shrink-0">{rankIndex + 1}.</span>
        <span className="font-bold truncate">{entry.name}</span>
        {entry.task && (
          <span className="inline-flex items-center shrink-0">
            <svg
              className="w-3.5 h-3.5 text-amber-300 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polygon points="12 2.5 14.9 8.6 21.5 9.5 16.7 14.1 17.9 20.7 12 17.5 6.1 20.7 7.3 14.1 2.5 9.5 9.1 8.6 12 2.5" />
            </svg>
          </span>
        )}
      </div>
      <span
        className={`font-bold shrink-0 ml-2 ${
          activeTab === 'score' && rankIndex === 0 ? 'text-ti9-accent' : 'text-slate-300'
        }`}
      >
        {activeTab === 'score' && normalizePlacement(entry.score)}
        {activeTab === 'power' && `Avg OVR: ${entry.power}`}
        {activeTab === 'economy' && `Saved: $${entry.saved}`}
      </span>
    </div>
  );

  return (
    <div className="min-h-screen bg-ti9-dark text-ti9-light p-4 flex flex-col">
      <button onClick={onBack} className="font-bold mb-4 text-ti9-accent hover:underline self-start">
        ← Back
      </button>

      <div className="relative overflow-hidden bg-gradient-to-b from-ti9-panel via-ti9-panel to-ti9-dark/95 p-5 rounded-2xl border border-ti9-accent/60 shadow-[0_8px_30px_rgba(0,0,0,0.45)] mb-5">
        <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-40 bg-ti9-accent/15 blur-3xl rounded-full" />

        <div className="relative flex items-center justify-between mb-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold tracking-widest uppercase bg-ti9-teal/15 text-ti9-teal border border-ti9-teal/30">
            <span className="w-1.5 h-1.5 rounded-full bg-ti9-teal animate-pulse" />
            {isPractice ? 'Practice Mode' : 'Daily Challenge'}
          </span>
          <span className="text-xs font-mono font-semibold text-slate-400 bg-ti9-dark/70 px-2.5 py-0.5 rounded-md border border-white/5">
            {formattedDate}
          </span>
        </div>

        <div className="relative text-center my-4">
          <h2 className="text-3xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-amber-100 to-ti9-accent drop-shadow-sm">
            {theme.title}
          </h2>
          <p className="text-sm font-medium text-ti9-teal/90 mt-1.5 max-w-sm mx-auto leading-snug">
            {theme.description || theme.desc}
          </p>
        </div>

        <div className="relative my-4 rounded-xl bg-gradient-to-r from-ti9-accent/15 via-ti9-dark/85 to-ti9-dark/90 border border-ti9-accent/40 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-ti9-accent mb-2">
            <svg
              className="w-3.5 h-3.5 text-ti9-accent shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="8" />
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3" />
              <path d="M12 19v3" />
              <path d="M2 12h3" />
              <path d="M19 12h3" />
            </svg>
            <span>Extra Task</span>
          </div>

          <div className="text-base font-bold text-white leading-snug mb-2.5">
            {task.desc}
          </div>

          <div className="pt-2 border-t border-ti9-accent/15 flex items-center justify-between text-xs text-slate-300">
            <span className="opacity-75">Reward:</span>
            <span className="font-semibold text-amber-300 flex items-center gap-1">
              <svg
                className="w-3.5 h-3.5 text-amber-300 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="12 2.5 14.9 8.6 21.5 9.5 16.7 14.1 17.9 20.7 12 17.5 6.1 20.7 7.3 14.1 2.5 9.5 9.1 8.6 12 2.5" />
              </svg>
              <span>{isPractice ? 'Practice only (no star)' : 'Star on leaderboard'}</span>
            </span>
          </div>
        </div>

        <div className="relative mt-4 pt-3.5 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 bg-ti9-dark/80 px-3.5 py-1.5 rounded-lg border border-emerald-500/30">
            <span className="text-xs uppercase tracking-wider font-bold text-slate-400">
              Budget:
            </span>
            <span className="text-lg font-mono font-black text-emerald-400 tracking-tight">
              ${theme.budget}
            </span>
          </div>

          <div className="text-[11px] text-slate-400 text-center sm:text-right leading-tight">
            Player ratings are hidden. Price is fixed.
          </div>
        </div>
      </div>

      <div className="flex-1 bg-ti9-panel rounded-xl border border-ti9-accent/20 overflow-hidden flex flex-col">
        <div className="flex border-b border-ti9-accent/20">
          <button
            onClick={() => {
              setPracticeDate(null);
              setActiveDate('today');
            }}
            className={`flex-1 py-3 font-bold text-sm ${
              !isPractice && activeDate === 'today'
                ? 'bg-ti9-accent/10 text-ti9-accent'
                : 'opacity-50'
            }`}
          >
            Today's Leaderboard
          </button>
          <button
            onClick={() => {
              setPracticeDate(null);
              setActiveDate('yesterday');
            }}
            className={`flex-1 py-3 font-bold text-sm ${
              !isPractice && activeDate === 'yesterday'
                ? 'bg-ti9-accent/10 text-ti9-accent'
                : 'opacity-50'
            }`}
          >
            Yesterday's Leaderboard
          </button>
        </div>

        <div className="flex bg-ti9-dark/30 border-b border-ti9-accent/10">
          {(
            [
              { id: 'score', label: 'Main' },
              { id: 'power', label: 'Power' },
              { id: 'economy', label: 'Economy' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 py-2 text-xs font-bold transition ${
                activeTab === tab.id
                  ? 'text-ti9-accent border-b-2 border-ti9-accent'
                  : 'text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-2 space-y-1 overflow-y-auto flex-1">
          {loading ? (
            <div className="text-center p-4 opacity-50 animate-pulse">...</div>
          ) : sortedLeaderboard.length === 0 ? (
            <div className="text-center p-4 opacity-50 text-sm">
              No one has completed the challenge yet.
            </div>
          ) : (
            <>
              {visibleEntries.map((entry, i) =>
                renderLeaderboardRow(entry, i, i === currentPlayerIndex)
              )}
              {currentPlayerEntry && (
                <>
                  <div className="text-center text-xs font-mono tracking-widest text-slate-500 py-1 select-none">
                    •••
                  </div>
                  {renderLeaderboardRow(currentPlayerEntry, currentPlayerIndex, true)}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* PAST DAILY CHALLENGES TRIGGER BAR */}
      <div className="mt-4 bg-ti9-panel rounded-xl border border-ti9-accent/20 px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Past Challenges
          </div>
          <div className="text-[11px] font-semibold text-ti9-teal truncate">
            {practiceDate
              ? `${formatShortDate(practiceDate)} · ${getThemeForDate(practiceDate).title}`
              : 'Practice archive · No stats'}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {practiceDate && (
            <button
              type="button"
              onClick={() => setPracticeDate(null)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-ti9-dark border border-white/10 text-slate-300 hover:text-white transition"
            >
              Today
            </button>
          )}
          <button
            type="button"
            onClick={() => setPastModalOpen(true)}
            className="bg-ti9-dark hover:bg-[#171226] border border-ti9-accent/45 hover:border-ti9-accent px-3 py-1.5 rounded-lg text-xs font-extrabold text-ti9-accent transition flex items-center gap-1.5 cursor-pointer"
          >
            <span>Browse ({recentDates.length})</span>
          </button>
        </div>
      </div>

      <div className="mt-4">
        <button
          onClick={() => onStart(practiceDate ?? undefined)}
          disabled={isStartDisabled}
          className="w-full bg-ti9-accent text-ti9-dark hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg py-4 font-bold text-lg transition shadow-[0_0_15px_rgba(212,175,55,0.4)]"
        >
          {isPractice
            ? `Start Practice (${formattedDate})`
            : playedToday
            ? "You already completed today's challenge"
            : 'Start Draft'}
        </button>
      </div>

      {/* PAST CHALLENGES MODAL */}
      {pastModalOpen && (
        <div
          onClick={() => setPastModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-ti9-dark border border-ti9-accent/50 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[78dvh]"
          >
            <div className="px-4 py-3.5 bg-ti9-panel border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-white">
                  Past Daily Challenges
                </h3>
                <p className="text-[11px] text-ti9-teal">
                  Practice only · Does not affect stats or leaderboard
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPastModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-ti9-dark/70 text-slate-400 hover:text-white flex items-center justify-center text-lg font-bold"
              >
                ×
              </button>
            </div>

            <div className="p-3 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
              {recentDates.map((d) => {
                const pastTheme = getThemeForDate(d);
                const isSelected = practiceDate === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setPracticeDate(d);
                      setPastModalOpen(false);
                    }}
                    className={`p-3 rounded-xl border text-left transition flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'bg-ti9-accent/15 border-ti9-accent shadow-[0_0_12px_rgba(212,175,55,0.2)]'
                        : 'bg-ti9-panel/80 border-white/10 hover:border-ti9-accent/50 hover:bg-ti9-panel'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-bold text-slate-400">
                        {d.split('-').reverse().join('.')}
                      </span>
                      <span className="text-[10px] font-mono font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        ${pastTheme.budget}
                      </span>
                    </div>

                    <div
                      className={`font-extrabold text-sm leading-tight truncate ${
                        isSelected ? 'text-ti9-accent' : 'text-white'
                      }`}
                    >
                      {pastTheme.title}
                    </div>

                    <div className="text-[11px] text-slate-400 line-clamp-1">
                      {pastTheme.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-4 py-3 bg-ti9-panel border-t border-white/10 flex items-center justify-between gap-2">
              {practiceDate ? (
                <button
                  type="button"
                  onClick={() => {
                    setPracticeDate(null);
                    setPastModalOpen(false);
                  }}
                  className="text-xs font-bold text-rose-400 hover:underline"
                >
                  Reset to Today
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">Last {recentDates.length} days</span>
              )}

              <button
                type="button"
                onClick={() => setPastModalOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-ti9-dark border border-ti9-accent/30 text-xs font-extrabold text-white hover:border-ti9-accent transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}