import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Heart,
  KeyRound,
  Search,
  Trophy,
  X,
} from 'lucide-react';
import type {
  HousemateCandidate,
  VoterSessionStatus,
  VotingState,
} from '../types/stream.ts';

interface FanVotingModalProps {
  open: boolean;
  onClose: () => void;
  voting: VotingState;
  voterSession: VoterSessionStatus | null;
  onVote: (housemateId: string, count?: number) => Promise<{ ok: boolean; error?: string }>;
  onSwitchVoterCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'HM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const AVATAR_TONES = [
  'from-[#6B3F23] to-[#9E623D]',
  'from-[#5C3A21] to-[#8C5A3C]',
  'from-[#4E3628] to-[#7D5A44]',
  'from-[#7A4426] to-[#B07148]',
  'from-[#3E271A] to-[#6B4631]',
];

export const FanVotingModal: React.FC<FanVotingModalProps> = ({
  open,
  onClose,
  voting,
  voterSession,
  onVote,
  onSwitchVoterCode,
}) => {
  const [activeTab, setActiveTab] = useState<'vote' | 'rankings'>('vote');
  const [search, setSearch] = useState<string>('');
  const [busyId, setBusyId] = useState<string>('');
  const [feedback, setFeedback] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [showCodeEditor, setShowCodeEditor] = useState<boolean>(false);
  const [codeInput, setCodeInput] = useState<string>('');
  const [switchingCode, setSwitchingCode] = useState<boolean>(false);

  const enabledHousemates = useMemo(
    () => (voting.housemates || []).filter((hm) => hm.enabled),
    [voting.housemates]
  );

  const rankedHousemates = useMemo(() => {
    return [...enabledHousemates].sort(
      (a, b) => (b.votes || 0) - (a.votes || 0) || a.name.localeCompare(b.name)
    );
  }, [enabledHousemates]);

  const rankById = useMemo(() => {
    const map = new Map<string, number>();
    rankedHousemates.forEach((hm, idx) => {
      map.set(hm.id, idx + 1);
    });
    return map;
  }, [rankedHousemates]);

  const filteredList = useMemo(() => {
    const base = activeTab === 'rankings' ? rankedHousemates : enabledHousemates;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (hm) =>
        hm.name.toLowerCase().includes(q) ||
        (hm.tagline || '').toLowerCase().includes(q)
    );
  }, [activeTab, rankedHousemates, enabledHousemates, search]);

  if (!open) return null;

  const dailyLimit = voterSession?.dailyLimit ?? voting.dailyVoteLimit ?? 10;
  const remaining = voterSession?.remainingVotesToday ?? dailyLimit;
  const usedToday = voterSession?.votesUsedToday ?? 0;
  const totalVotes = voting.totalVotesCast || enabledHousemates.reduce((s, h) => s + (h.votes || 0), 0);

  const handleCast = async (hm: HousemateCandidate, count = 1) => {
    setErrorMsg('');
    setFeedback('');
    setBusyId(hm.id);
    try {
      const res = await onVote(hm.id, count);
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not submit your vote.');
      } else {
        setFeedback(`Cast +${count} vote${count > 1 ? 's' : ''} for ${hm.name}!`);
      }
    } finally {
      setBusyId('');
    }
  };

  const handleCopyCode = async () => {
    if (!voterSession?.voterCode || typeof navigator === 'undefined') return;
    try {
      await navigator.clipboard.writeText(voterSession.voterCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard permission failure
    }
  };

  const handleApplyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase();
    if (cleaned.length < 4) {
      setErrorMsg('Voter code must be at least 4 characters (e.g. CAP-1A2B3C).');
      return;
    }
    setSwitchingCode(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const res = await onSwitchVoterCode(cleaned);
      if (!res.ok) {
        setErrorMsg(res.error || 'Invalid voter code.');
      } else {
        setShowCodeEditor(false);
        setCodeInput('');
        setFeedback(`Loaded voter code ${cleaned}.`);
      }
    } finally {
      setSwitchingCode(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F120A]/60 backdrop-blur-xs p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Housemates Fan Voting"
    >
      <div
        className="w-full max-w-4xl rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] shadow-[0_24px_70px_rgba(20,10,4,0.3)] overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E8DDD0] bg-[#EFE7DA] flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#6B3F23] text-[#FFFDF9] flex items-center justify-center shrink-0">
              <Heart className="w-5 h-5 fill-current" />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-[#2C1A10]">
                Housemates Fan Voting
              </h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6F5341]">
                <span className="font-semibold text-[#2C1A10] tabular-nums">
                  {remaining}/{dailyLimit} Free Votes Left Today
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {totalVotes.toLocaleString()} Total Community Votes
                </span>
                <span aria-hidden="true">·</span>
                <span>Resets Daily</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#F5EFE6] text-[#4E3628] flex items-center justify-center transition-colors shrink-0"
            aria-label="Close fan voting"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Daily Voter Code & Filter Bar */}
        <div className="px-5 py-3 border-b border-[#EFE7DA] bg-[#FAF6EF] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <KeyRound className="w-3.5 h-3.5 text-[#6B3F23] shrink-0" />
            <span className="text-[#6F5341]">Your Daily Code:</span>
            <code className="font-mono font-bold text-[#2C1A10] bg-[#EFE7DA] px-2 py-0.5 rounded">
              {voterSession?.voterCode || 'Loading...'}
            </code>
            <button
              type="button"
              onClick={handleCopyCode}
              className="px-2 py-1 rounded-lg border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-[11px] font-medium text-[#4E3628] inline-flex items-center gap-1 transition-colors"
            >
              {copiedCode ? <Check className="w-3 h-3 text-[#2E6F40]" /> : <Copy className="w-3 h-3" />}
              <span>{copiedCode ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCodeEditor((v) => !v)}
              className="text-[11px] font-medium text-[#6B3F23] hover:underline"
            >
              {showCodeEditor ? 'Cancel' : 'Use existing code'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EFE7DA] border border-[#DFD3C3]">
              <button
                type="button"
                onClick={() => setActiveTab('vote')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'vote'
                    ? 'bg-[#6B3F23] text-[#FFFDF9]'
                    : 'text-[#6F5341] hover:text-[#2C1A10]'
                }`}
              >
                Vote ({enabledHousemates.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('rankings')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeTab === 'rankings'
                    ? 'bg-[#6B3F23] text-[#FFFDF9]'
                    : 'text-[#6F5341] hover:text-[#2C1A10]'
                }`}
              >
                <Trophy className="w-3.5 h-3.5" />
                <span>Rankings</span>
              </button>
            </div>

            <div className="relative flex-1 sm:w-48">
              <Search className="w-3.5 h-3.5 text-[#9A7E6B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find housemate..."
                className="w-full min-h-[36px] pl-8 pr-2.5 py-1 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-xs text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
              />
            </div>
          </div>
        </div>

        {showCodeEditor && (
          <form
            onSubmit={handleApplyCode}
            className="px-5 py-3 border-b border-[#EFE7DA] bg-[#F5EFE6] flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter voter code (e.g. CAP-A1B2C3)"
              className="flex-1 min-w-[180px] min-h-[38px] px-3 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-xs font-mono text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
            />
            <button
              type="submit"
              disabled={switchingCode}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
            >
              {switchingCode ? 'Checking...' : 'Load Code'}
            </button>
          </form>
        )}

        {(feedback || errorMsg || remaining === 0) && (
          <div
            className={`px-5 py-2.5 text-xs font-medium border-b ${
              errorMsg
                ? 'bg-[#C23B2B]/10 border-[#C23B2B]/25 text-[#9E2B1E]'
                : remaining === 0 && !feedback
                  ? 'bg-[#EFE7DA] border-[#DFD3C3] text-[#4E3628]'
                  : 'bg-[#2E6F40]/10 border-[#2E6F40]/25 text-[#225430]'
            }`}
          >
            {errorMsg ||
              feedback ||
              `You have used all ${usedToday}/${dailyLimit} free votes today. Daily votes reset tomorrow!`}
          </div>
        )}

        {/* Content Body */}
        <div className="overflow-y-auto p-4 sm:p-5 flex-1">
          {filteredList.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#6F5341]">
              No housemates matched "{search}".
            </div>
          ) : activeTab === 'rankings' ? (
            <div className="space-y-2.5">
              {filteredList.map((hm) => {
                const rank = rankById.get(hm.id) || 1;
                const pct = totalVotes > 0 ? (hm.votes / totalVotes) * 100 : 0;
                const tone = AVATAR_TONES[(rank - 1) % AVATAR_TONES.length];
                return (
                  <div
                    key={hm.id}
                    className="rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] p-3 flex items-center gap-3.5"
                  >
                    <div
                      className={`w-8 text-center font-mono text-sm font-bold tabular-nums shrink-0 ${
                        rank === 1
                          ? 'text-[#B45309]'
                          : rank <= 3
                            ? 'text-[#6B3F23]'
                            : 'text-[#6F5341]'
                      }`}
                    >
                      {rank === 1 ? (
                        <Crown className="w-4 h-4 mx-auto text-[#D97706]" />
                      ) : (
                        `#${rank}`
                      )}
                    </div>

                    <div className="h-12 w-12 rounded-xl overflow-hidden shrink-0 border border-[#DFD3C3]">
                      {hm.imageUrl ? (
                        <img
                          src={hm.imageUrl}
                          alt={hm.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div
                          className={`h-full w-full bg-gradient-to-br ${tone} flex items-center justify-center text-xs font-bold text-[#FFFDF9]`}
                        >
                          {getInitials(hm.name)}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-display text-sm font-bold text-[#2C1A10] truncate">
                          {hm.name}
                        </span>
                        <span className="font-mono text-xs font-bold text-[#6B3F23] tabular-nums shrink-0">
                          {hm.votes.toLocaleString()} votes ({pct.toFixed(1)}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#EFE7DA] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#6B3F23] transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(pct, hm.votes > 0 ? 3 : 0))}%` }}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={remaining <= 0 || busyId === hm.id}
                      onClick={() => void handleCast(hm, 1)}
                      className="min-h-[38px] px-3 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-[#FFFDF9] flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      <Heart className="w-3.5 h-3.5 fill-current" />
                      <span>Vote</span>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {filteredList.map((hm, idx) => {
                const rank = rankById.get(hm.id) || idx + 1;
                const tone = AVATAR_TONES[idx % AVATAR_TONES.length];
                const isBusy = busyId === hm.id;
                return (
                  <div
                    key={hm.id}
                    className="rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] overflow-hidden flex flex-col"
                  >
                    <div className="p-3.5 flex items-center gap-3 flex-1">
                      <div className="h-14 w-14 rounded-xl overflow-hidden shrink-0 border border-[#DFD3C3]">
                        {hm.imageUrl ? (
                          <img
                            src={hm.imageUrl}
                            alt={hm.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div
                            className={`h-full w-full bg-gradient-to-br ${tone} flex items-center justify-center text-sm font-bold text-[#FFFDF9]`}
                          >
                            {getInitials(hm.name)}
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#6F5341] font-mono tabular-nums">
                          <span className="font-semibold text-[#6B3F23]">Rank #{rank}</span>
                          <span aria-hidden="true">·</span>
                          <span>{hm.votes.toLocaleString()} votes</span>
                        </div>
                        <h3 className="font-display text-sm font-bold text-[#2C1A10] truncate mt-0.5">
                          {hm.name}
                        </h3>
                        {hm.tagline && (
                          <p className="text-[11px] text-[#6F5341] truncate">{hm.tagline}</p>
                        )}
                      </div>
                    </div>

                    <div className="px-3.5 pb-3.5 pt-1 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={remaining <= 0 || isBusy}
                        onClick={() => void handleCast(hm, 1)}
                        className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-[#FFFDF9] flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Heart className="w-3.5 h-3.5 fill-current" />
                        <span>{isBusy ? 'Voting...' : '+1 Vote'}</span>
                      </button>

                      {remaining >= 5 && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCast(hm, Math.min(5, remaining))}
                          className="min-h-[40px] px-3 rounded-lg border border-[#D9CBB9] bg-[#EFE7DA] hover:bg-[#E4D7C5] text-xs font-semibold text-[#2C1A10] tabular-nums transition-colors"
                          title="Cast 5 votes at once"
                        >
                          +5
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
