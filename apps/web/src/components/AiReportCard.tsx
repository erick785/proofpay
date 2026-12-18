import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { EvidenceRef, RoundSummary, VerificationReport } from '../types';

interface AiReportCardProps {
  criteria: string[];
  criteriaMissingLocal?: boolean;
  criteriaHashHex: string;
  report: VerificationReport | null;
  roundsSummary?: RoundSummary[];
  selectedRound: number;
  expandedCriterionId: string | null;
  onSelectCriterion: (criterionId: string, firstDiffRef?: EvidenceRef) => void;
  onSelectRound?: (round: number) => void;
  onJumpToEvidence?: (ref: EvidenceRef, criterionId: string) => void;
}

function shortFile(file?: string): string {
  if (!file) return '';
  const parts = file.split('/');
  return parts[parts.length - 1] || file;
}

/**
 * Display-only sanitizer that strips internal evidence catalog IDs such as
 * "(E2)", "(E9–E26)", "(deleted lines E9–E26)", or "(E67, E71, E76)" so AI
 * summaries read like natural English without mutating stored report JSON.
 */
function cleanAuditText(text: string): string {
  return text
    .replace(/\s*\((?:[^()]*?\b)?E\d+(?:(?:\s*[,–—-]\s*|\s+and\s+)E?\d+)*\)/g, '')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Unified Criteria & AI Audit interactive card in dark orbital glass.
 * Clicking a criterion expands its detailed audit reasoning inline AND highlights
 * the exact cited line in the right-hand Code Diff pane.
 */
export const AiReportCard: React.FC<AiReportCardProps> = ({
  criteria,
  criteriaMissingLocal,
  criteriaHashHex,
  report,
  roundsSummary = [],
  selectedRound,
  expandedCriterionId,
  onSelectCriterion,
  onSelectRound,
  onJumpToEvidence,
}) => {
  const isNeedsReview = report?.outcome === 'NEEDS_REVIEW';

  return (
    <div className="rounded-2xl border border-violet-400/20 bg-[#0B0918]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-lg ring-1 ${
              !report
                ? 'bg-white/[0.05] text-slate-400 ring-white/10'
                : report.outcome === 'PASSED'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35'
                  : isNeedsReview
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-400/35'
                    : 'bg-rose-500/15 text-rose-300 ring-rose-400/35'
            }`}
          >
            {!report ? (
              <ShieldCheck className="h-5 w-5" />
            ) : report.outcome === 'PASSED' ? (
              <ShieldCheck className="h-5 w-5" />
            ) : isNeedsReview ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <ShieldAlert className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">
                Criteria &amp; AI Audit ({criteria.length})
              </h3>
              {report && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                    report.engineMode === 'live_llm'
                      ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35'
                      : 'bg-amber-500/15 text-amber-200 ring-amber-400/35'
                  }`}
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  {report.engineMode === 'live_llm' ? 'Live LLM' : 'Deterministic Demo'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {report
                ? `Round #${report.round} · Commit ${report.commitSha.slice(0, 8)} · Click any criterion to inspect cited diff line`
                : `Immutable SHA-256 ${criteriaHashHex.slice(0, 12)}… · Awaiting PR audit`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {roundsSummary.length > 1 && onSelectRound && (
            <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.04] p-0.5 text-[11px]">
              {roundsSummary.map((r) => (
                <button
                  key={r.round}
                  type="button"
                  onClick={() => onSelectRound(r.round)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                    selectedRound === r.round
                      ? 'orbital-dock-active text-white'
                      : 'border border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Round {r.round}
                </button>
              ))}
            </div>
          )}

          {report && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-xs font-bold ring-1 tabular-nums ${
                report.outcome === 'PASSED'
                  ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40'
                  : isNeedsReview
                    ? 'bg-amber-500/20 text-amber-200 ring-amber-400/40'
                    : 'bg-rose-500/20 text-rose-200 ring-rose-400/40'
              }`}
            >
              <span>{report.score}/100</span>
              <span className="opacity-90">
                {report.outcome === 'NEEDS_REVIEW'
                  ? 'NEEDS REVIEW'
                  : report.outcome === 'PASSED'
                    ? 'PASSED'
                    : 'REJECTED'}
              </span>
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3 p-4">
        {/* Needs Review / Fallback Banner */}
        {report && (isNeedsReview || report.fallbackReason) && (
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <div className="font-bold text-amber-200">
                  Held in Needs Review — Zero Auto-Release
                </div>
                <p className="mt-0.5 text-amber-100/85">
                  {report.fallbackReason || cleanAuditText(report.summary)}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Prompt Injection Alert Banner */}
        {report?.promptInjectionDetected && (
          <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 p-3.5 text-xs">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <div className="space-y-1.5">
                <div className="font-bold text-rose-200">
                  Adversarial Prompt-Injection Attempt Blocked
                </div>
                <p className="text-rose-100/85">
                  Untrusted PR instructions were isolated and rejected on-chain.
                </p>
                <div className="flex flex-wrap gap-1">
                  {report.injectionFindings.slice(0, 3).map((finding, i) => (
                    <span
                      key={i}
                      className="rounded bg-[#090714] px-2 py-0.5 font-mono text-[10px] text-rose-200 ring-1 ring-rose-400/35"
                    >
                      {finding}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Unified Interactive Criteria Rows */}
        {criteriaMissingLocal ? (
          <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            Original off-chain criteria text is not cached on this machine (on-chain SHA-256:{' '}
            <code className="font-mono">{criteriaHashHex.slice(0, 16)}…</code>).
          </p>
        ) : (
          <div className="space-y-2">
            {criteria.map((criterionText, idx) => {
              const id = `c${idx + 1}`;
              const evalItem = report?.criteriaResults[idx];
              const isExpanded = expandedCriterionId === id;
              const diffRefs =
                evalItem?.evidenceRefs.filter((r) => r.kind === 'diff' && r.file && r.lineStart) ||
                [];
              const ciRefs = evalItem?.evidenceRefs.filter((r) => r.kind === 'ci') || [];
              const firstDiff = diffRefs[0];

              return (
                <div
                  key={id}
                  className={`rounded-xl border transition ${
                    isExpanded
                      ? 'border-violet-400/45 bg-violet-500/[0.12] ring-1 ring-violet-400/25'
                      : 'border-white/[0.08] bg-white/[0.03] hover:border-violet-400/30 hover:bg-white/[0.05]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectCriterion(id, firstDiff)}
                    className="flex w-full items-start gap-2.5 px-3.5 py-3 text-left"
                  >
                    <div className="mt-0.5 shrink-0">
                      {!evalItem ? (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full border border-white/20 font-mono text-[9px] font-bold text-slate-400">
                          {idx + 1}
                        </span>
                      ) : evalItem.status === 'passed' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : evalItem.status === 'needs_review' ? (
                        <AlertTriangle className="h-4 w-4 text-amber-400" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-400" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold leading-snug text-slate-100">
                          {criterionText}
                        </span>
                        <span className="mt-0.5 shrink-0 text-slate-400">
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 text-violet-300" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </span>
                      </div>

                      {/* Compact Evidence Pills */}
                      {(diffRefs.length > 0 || ciRefs.length > 0) && (
                        <div className="flex flex-wrap gap-1.5">
                          {diffRefs.slice(0, 4).map((ref) => (
                            <span
                              key={ref.evidenceId}
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToEvidence?.(ref, id);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.stopPropagation();
                                  onJumpToEvidence?.(ref, id);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-200 ring-1 ring-violet-400/35 transition hover:bg-violet-500/25"
                              title={`Jump to ${ref.file}:${ref.lineStart}`}
                            >
                              <Code2 className="h-2.5 w-2.5" />
                              {shortFile(ref.file)}:{ref.lineStart}
                            </span>
                          ))}
                          {ciRefs.slice(0, 3).map((ref) => (
                            <span
                              key={ref.evidenceId}
                              className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ring-1 ${
                                ref.checkConclusion === 'success'
                                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30'
                                  : 'bg-rose-500/15 text-rose-200 ring-rose-400/30'
                              }`}
                            >
                              CI: {ref.checkName}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </button>

                  {/* Expanded Inline Audit Reasoning */}
                  {isExpanded && (
                    <div className="border-t border-violet-400/20 px-3.5 py-2.5 pl-10 text-xs leading-relaxed text-slate-300">
                      {evalItem ? (
                        <>
                          <p>{cleanAuditText(evalItem.evidence)}</p>
                          {firstDiff && (
                            <p className="mt-1 font-mono text-[10px] text-sky-300">
                              Highlighted in Code Diff → {firstDiff.file}:{firstDiff.lineStart}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-slate-400">
                          Not audited yet. Submit a PR and run AI Verification to attach line-level
                          evidence.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {report && (
          <p className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-slate-300">
            {cleanAuditText(report.summary)}
          </p>
        )}
      </div>
    </div>
  );
};
