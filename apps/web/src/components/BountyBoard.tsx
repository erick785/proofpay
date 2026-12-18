import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  Clock,
  Fingerprint,
  GitBranch,
  HelpCircle,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { BountyItem, BountyStatus, HealthData } from '../types';
import { MetricsRow } from './MetricsRow';

interface BountyBoardProps {
  bounties: BountyItem[];
  health: HealthData | null;
  loading: boolean;
  canSign?: boolean;
  chainTimeSecs: number;
  onSelect: (bountyId: number) => void;
  onOpenCreate: () => void;
  onStartGuidedDemo: () => void;
}

type FilterTab = 'all' | 'open' | 'review' | 'disputed' | 'settled';

export function getBountyExpiry(
  b: Pick<BountyItem, 'status' | 'submissionDeadline' | 'reviewDeadline' | 'disputeDeadline'>,
  chainTimeSecs: number
): {
  isSubmissionExpired: boolean;
  isReviewExpired: boolean;
  isDisputeExpired: boolean;
  isExpired: boolean;
} {
  const isSubmissionExpired =
    (b.status === 'Open' || b.status === 'VerifiedFailed') &&
    b.submissionDeadline > 0 &&
    chainTimeSecs >= b.submissionDeadline;
  const isReviewExpired =
    b.status === 'Submitted' &&
    b.reviewDeadline > 0 &&
    chainTimeSecs >= b.reviewDeadline;
  const isDisputeExpired =
    b.status === 'Disputed' &&
    b.disputeDeadline > 0 &&
    chainTimeSecs >= b.disputeDeadline;
  return {
    isSubmissionExpired,
    isReviewExpired,
    isDisputeExpired,
    isExpired: isSubmissionExpired || isReviewExpired || isDisputeExpired,
  };
}

export function statusBadgeClass(
  status: BountyStatus,
  needsReview?: boolean,
  isExpired?: boolean
): string {
  if (isExpired) {
    return 'bg-amber-500/15 text-amber-200 ring-amber-400/35';
  }
  if (needsReview && status === 'Submitted') {
    return 'bg-amber-500/15 text-amber-200 ring-amber-400/35';
  }
  switch (status) {
    case 'Open':
      return 'bg-violet-500/20 text-violet-200 ring-violet-400/40';
    case 'Submitted':
      return 'bg-sky-500/15 text-sky-200 ring-sky-400/35';
    case 'VerifiedPassed':
      return 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35';
    case 'VerifiedFailed':
      return 'bg-rose-500/15 text-rose-200 ring-rose-400/35';
    case 'Disputed':
      return 'bg-amber-500/15 text-amber-200 ring-amber-400/35';
    case 'Released':
      return 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35';
    case 'Refunded':
    case 'Cancelled':
      return 'bg-white/[0.06] text-slate-300 ring-white/15';
    default:
      return 'bg-white/[0.06] text-slate-300 ring-white/15';
  }
}

export function statusDisplayLabel(
  status: BountyStatus,
  opts?: {
    challengeDeadline?: number;
    chainTimeSecs?: number;
    needsReview?: boolean;
    isExpired?: boolean;
  }
): string {
  if (opts?.isExpired) {
    return 'Expired · Refundable';
  }
  if (opts?.needsReview && status === 'Submitted') {
    return 'Needs Review (Held)';
  }
  if (status === 'VerifiedPassed') {
    if (opts?.challengeDeadline && opts?.chainTimeSecs && opts.chainTimeSecs >= opts.challengeDeadline) {
      return 'Ready to Release';
    }
    return 'AI Passed · Challenge Window';
  }
  if (status === 'VerifiedFailed') return 'AI Rejected · Resubmit';
  return status;
}

function getNextStepBadge(
  b: BountyItem,
  chainTimeSecs: number,
  isExpired: boolean
): { label: string; cls: string } {
  if (isExpired) {
    return {
      label: 'Next: Claim timeout refund',
      cls: 'bg-amber-500/15 text-amber-200 ring-amber-400/35',
    };
  }
  switch (b.status) {
    case 'Open':
      return {
        label: 'Next: Contributor submits PR',
        cls: 'bg-violet-500/15 text-violet-200 ring-violet-400/35',
      };
    case 'Submitted':
      if (b.needsReviewReason) {
        return {
          label: 'Needs manual review',
          cls: 'bg-amber-500/15 text-amber-200 ring-amber-400/35',
        };
      }
      return {
        label: 'Next: Run AI audit',
        cls: 'bg-sky-500/15 text-sky-200 ring-sky-400/35',
      };
    case 'VerifiedFailed':
      return {
        label: 'Next: Contributor resubmits PR',
        cls: 'bg-rose-500/15 text-rose-200 ring-rose-400/35',
      };
    case 'VerifiedPassed':
      if (b.challengeDeadline > 0 && chainTimeSecs >= b.challengeDeadline) {
        return {
          label: 'Next: Ready to release payout',
          cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35',
        };
      }
      return {
        label: 'Next: Challenge window (Alice)',
        cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35',
      };
    case 'Disputed':
      return {
        label: 'Next: Arbiter Carol decides',
        cls: 'bg-amber-500/15 text-amber-200 ring-amber-400/35',
      };
    case 'Released':
      return {
        label: 'Paid to Bob ✓',
        cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30',
      };
    case 'Refunded':
    case 'Cancelled':
      return {
        label: 'Refunded to Alice',
        cls: 'bg-white/[0.06] text-slate-300 ring-white/15',
      };
    default:
      return {
        label: 'Inspect Workbench',
        cls: 'bg-white/[0.06] text-slate-300 ring-white/15',
      };
  }
}

export const BountyBoard: React.FC<BountyBoardProps> = ({
  bounties,
  health,
  loading,
  canSign = true,
  chainTimeSecs,
  onSelect,
  onOpenCreate,
  onStartGuidedDemo,
}) => {
  const [tab, setTab] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');
  const [showGuide, setShowGuide] = useState(true);

  const filtered = useMemo(() => {
    let list = bounties;
    switch (tab) {
      case 'open':
        list = list.filter((b) => b.status === 'Open' && !getBountyExpiry(b, chainTimeSecs).isExpired);
        break;
      case 'review':
        list = list.filter(
          (b) =>
            ['Submitted', 'VerifiedPassed', 'VerifiedFailed'].includes(b.status) &&
            !getBountyExpiry(b, chainTimeSecs).isExpired
        );
        break;
      case 'disputed':
        list = list.filter(
          (b) => b.status === 'Disputed' && !getBountyExpiry(b, chainTimeSecs).isExpired
        );
        break;
      case 'settled':
        list = list.filter((b) => ['Released', 'Refunded', 'Cancelled'].includes(b.status));
        break;
    }

    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.repoRef.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q) ||
        `#${b.id}`.includes(q) ||
        b.tokenSymbol.toLowerCase().includes(q)
    );
  }, [bounties, tab, query, chainTimeSecs]);

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: 'All', count: bounties.length },
    {
      id: 'open',
      label: 'Open',
      count: bounties.filter(
        (b) => b.status === 'Open' && !getBountyExpiry(b, chainTimeSecs).isExpired
      ).length,
    },
    {
      id: 'review',
      label: 'In Review',
      count: bounties.filter(
        (b) =>
          ['Submitted', 'VerifiedPassed', 'VerifiedFailed'].includes(b.status) &&
          !getBountyExpiry(b, chainTimeSecs).isExpired
      ).length,
    },
    {
      id: 'disputed',
      label: 'Disputed',
      count: bounties.filter(
        (b) => b.status === 'Disputed' && !getBountyExpiry(b, chainTimeSecs).isExpired
      ).length,
    },
    {
      id: 'settled',
      label: 'Settled',
      count: bounties.filter((b) => ['Released', 'Refunded', 'Cancelled'].includes(b.status)).length,
    },
  ];

  return (
    <section className="space-y-4">
      {/* Compact Orbital Hero Header + Dismissible 3-Step Guided Strip */}
      <div className="space-y-3 pt-1">
        <div className="text-center">
          <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-[26px]">
            <span className="orbital-grad-text">Escrow Smarter.</span> Verify On-Chain.
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            AI-verified open-source bounties settled on Stellar Protocol 30 with Passkey dispute windows.
          </p>
        </div>

        {showGuide && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-400/25 bg-white/[0.04] px-4 py-2.5 backdrop-blur-xl">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-slate-300">
              <span className="font-semibold text-violet-200">How ProofPay works:</span>
              <span className="inline-flex items-center gap-1.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-500/30 font-mono text-[10px] font-bold text-violet-100 ring-1 ring-violet-400/50">
                  1
                </span>
                <strong className="font-semibold text-white">Lock bounty</strong>
                <span className="text-slate-400">(Alice)</span>
              </span>
              <ArrowRight className="h-3 w-3 shrink-0 text-slate-600" />
              <span className="inline-flex items-center gap-1.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 font-mono text-[10px] font-bold text-sky-100 ring-1 ring-sky-400/45">
                  2
                </span>
                <strong className="font-semibold text-white">Submit PR &amp; AI audit</strong>
                <span className="text-slate-400">(Bob)</span>
              </span>
              <ArrowRight className="h-3 w-3 shrink-0 text-slate-600" />
              <span className="inline-flex items-center gap-1.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/25 font-mono text-[10px] font-bold text-emerald-100 ring-1 ring-emerald-400/45">
                  3
                </span>
                <strong className="font-semibold text-white">
                  Auto-payout or Passkey dispute
                </strong>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onStartGuidedDemo}
                disabled={!canSign}
                title={
                  canSign
                    ? 'Open New Bounty pre-filled with a clean Testnet demo template'
                    : 'Read-only mode: run npm run deploy:testnet to generate local Testnet keys'
                }
                className="orbital-glow-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Try Guided Demo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Dismiss how it works guide"
                title="Hide guide"
                className="rounded-full p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Glowing Orbital Command Deck Shell */}
      <div className="orbital-deck space-y-4 rounded-2xl p-4 sm:p-5">
        <MetricsRow bounties={bounties} health={health} chainTimeSecs={chainTimeSecs} />

        {/* Toolbar: Status Filter Tabs + Reopen Guide Link + Inline Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1">
              {tabs.map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? 'orbital-dock-active text-white'
                        : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                    }`}
                  >
                    {t.label}
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                        active ? 'bg-white/15 text-white' : 'bg-white/[0.06] text-slate-400'
                      }`}
                    >
                      {t.count}
                    </span>
                  </button>
                );
              })}
            </div>
            {!showGuide && (
              <button
                type="button"
                onClick={() => setShowGuide(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 transition hover:text-violet-300"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                How it works
              </button>
            )}
          </div>

          {/* Inline Search Input */}
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search bounties, repos, or #id…"
              className="w-full rounded-xl border border-white/10 bg-[#0A0816]/90 py-1.5 pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {loading && bounties.length === 0 ? (
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-12 text-center text-sm text-slate-400">
            Loading live escrowed bounties from Stellar Testnet…
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center">
            <p className="text-sm font-medium text-slate-200">
              {query ? `No bounties matching "${query}".` : 'No bounties in this view yet.'}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {query
                ? 'Try clearing your search or switching status filters.'
                : 'Import a public GitHub issue or pick a demo template to lock Testnet SAC escrow.'}
            </p>
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setTab('all');
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-4 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
              >
                Reset Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenCreate}
                disabled={!canSign}
                title={
                  canSign
                    ? 'Create and fund a new escrowed bounty'
                    : 'Read-only mode: run npm run deploy:testnet to generate local Testnet keys'
                }
                className="orbital-glow-btn mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                {canSign ? 'Create First Bounty' : 'Read-Only Mode'}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {filtered.map((b) => {
              const { isExpired } = getBountyExpiry(b, chainTimeSecs);
              const nextStep = getNextStepBadge(b, chainTimeSecs, isExpired);
              const isHotOpen = b.status === 'Open' && !isExpired;

              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelect(b.id)}
                  className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition ${
                    isHotOpen
                      ? 'border-violet-400/40 bg-gradient-to-br from-violet-500/[0.14] via-indigo-500/[0.06] to-sky-500/[0.06] shadow-[0_0_24px_-10px_rgba(139,92,246,0.45)] hover:border-violet-300/70'
                      : 'border-white/[0.08] bg-white/[0.028] hover:border-violet-400/40 hover:bg-white/[0.05]'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-400">
                          #{b.id}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${statusBadgeClass(b.status, Boolean(b.needsReviewReason), isExpired)}`}
                        >
                          {statusDisplayLabel(b.status, {
                            challengeDeadline: b.challengeDeadline,
                            chainTimeSecs,
                            needsReview: Boolean(b.needsReviewReason),
                            isExpired,
                          })}
                        </span>
                        {b.latestReport?.promptInjectionDetected && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-200 ring-1 ring-rose-400/40">
                            <ShieldAlert className="h-3 w-3" />
                            Injection Blocked
                          </span>
                        )}
                      </div>

                      <div className="flex items-baseline gap-1 rounded-lg border border-white/10 bg-[#070513]/85 px-2.5 py-1 text-white">
                        <span className="font-mono text-sm font-bold tabular-nums">
                          {b.amountDisplay}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-sky-300">
                          {b.tokenSymbol}
                        </span>
                      </div>
                    </div>

                    <h3 className="mt-2.5 text-[15px] font-bold leading-snug text-slate-100 transition group-hover:text-violet-200">
                      {b.title}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
                      {b.description}
                    </p>
                  </div>

                  <div className="mt-3.5 space-y-2.5 border-t border-white/[0.07] pt-3 text-xs text-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="inline-flex min-w-0 items-center gap-1 font-mono text-[11px] text-slate-300"
                          title={b.repoRef}
                        >
                          <GitBranch className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          <span className="truncate">{b.repoRef}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px]">
                          <CheckSquare className="h-3 w-3 text-slate-500" />
                          {b.criteria.length}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px]">
                          <Clock className="h-3 w-3 text-slate-500" />
                          {b.challengeWindowSecs < 60
                            ? `${b.challengeWindowSecs}s`
                            : b.challengeWindowSecs < 3600
                              ? `${Math.round(b.challengeWindowSecs / 60)}m`
                              : `${Math.round(b.challengeWindowSecs / 3600)}h`}
                        </span>
                        {b.passkeyEnabled && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-emerald-300">
                            <Fingerprint className="h-3 w-3" />
                            Passkey
                          </span>
                        )}
                      </div>

                      {b.reportSha256Hex && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-violet-200 ring-1 ring-violet-400/35 tabular-nums">
                          <Sparkles className="h-3 w-3" />
                          {b.verdictScore}/100
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ${nextStep.cls}`}
                      >
                        {nextStep.label}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-violet-300 transition group-hover:translate-x-0.5 group-hover:text-sky-300">
                        Workbench
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
