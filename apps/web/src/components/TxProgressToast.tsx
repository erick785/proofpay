import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { TxTrackerState } from '../txTracker';

interface TxProgressToastProps {
  state: TxTrackerState | null;
  onDismiss: () => void;
}

export const TxProgressToast: React.FC<TxProgressToastProps> = ({ state, onDismiss }) => {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [collapsed, setCollapsed] = useState(false);

  // Reset to expanded whenever a brand-new transaction starts
  useEffect(() => {
    if (state?.id) {
      setCollapsed(false);
    }
  }, [state?.id]);

  // Auto-compact confirmed toasts after 6s so they never block cards or forms underneath
  useEffect(() => {
    if (!state || state.phase !== 'confirmed') return;
    const timer = window.setTimeout(() => {
      setCollapsed(true);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [state?.id, state?.phase]);

  useEffect(() => {
    if (!state) return;
    const isRunning = state.phase === 'signing' || state.phase === 'confirming';
    if (!isRunning) {
      setElapsedMs(Math.max(0, (state.finishedAtMs ?? Date.now()) - state.startedAtMs));
      return;
    }
    setElapsedMs(Math.max(0, Date.now() - state.startedAtMs));
    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - state.startedAtMs));
    }, 100);
    return () => window.clearInterval(timer);
  }, [state]);

  if (!state) return null;

  const isRunning = state.phase === 'signing' || state.phase === 'confirming';
  const isConfirmed = state.phase === 'confirmed';
  const isHeld = state.phase === 'held';
  const isError = state.phase === 'error';
  const elapsedLabel = `${(elapsedMs / 1000).toFixed(1)}s`;

  const step1Done = state.phase === 'confirming' || isConfirmed || isHeld;
  const step1Active = state.phase === 'signing';
  const step2Done = isConfirmed || isHeld;
  const step2Active = state.phase === 'confirming';
  const step3Done = isConfirmed || isHeld;

  const borderClass = isConfirmed
    ? 'border-emerald-400/40 ring-1 ring-emerald-400/20 shadow-[0_0_32px_-8px_rgba(16,185,129,0.45)]'
    : isHeld
      ? 'border-amber-400/40 ring-1 ring-amber-400/20 shadow-[0_0_32px_-8px_rgba(245,158,11,0.4)]'
      : isError
        ? 'border-rose-400/40 ring-1 ring-rose-400/20 shadow-[0_0_32px_-8px_rgba(244,63,94,0.4)]'
        : 'border-violet-400/40 ring-1 ring-violet-400/20 shadow-[0_0_36px_-8px_rgba(139,92,246,0.5)]';

  const headerBgClass = isConfirmed
    ? 'bg-emerald-500/15 border-emerald-400/25'
    : isHeld
      ? 'bg-amber-500/15 border-amber-400/25'
      : isError
        ? 'bg-rose-500/15 border-rose-400/25'
        : 'bg-violet-500/15 border-violet-400/25';

  const confirmedTitle = state.confirmedHeadline
    ? state.confirmedHeadline
    : state.ledger
      ? `Confirmed on Ledger #${state.ledger.toLocaleString()}`
      : 'Confirmed on Stellar Testnet';

  if (collapsed) {
    return (
      <aside
        role="status"
        aria-live="polite"
        className={`fixed bottom-4 right-4 z-[60] flex max-w-sm items-center gap-2 rounded-full border bg-[#0D0B1C]/95 px-3.5 py-2 text-slate-100 backdrop-blur-2xl transition-all ${borderClass}`}
      >
        {isRunning && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-300" />}
        {isConfirmed && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
        {isHeld && <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
        {isError && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />}
        <span className="truncate text-xs font-semibold text-white">
          {isConfirmed ? confirmedTitle : state.title}
        </span>
        {step3Done && state.explorerUrl && (
          <a
            href={state.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] font-semibold text-sky-300 hover:underline"
          >
            TX
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand transaction status"
          title="Expand details"
          className="rounded-full p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss transaction status"
          title="Dismiss"
          className="rounded-full p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      className={`fixed bottom-4 right-4 z-[60] w-[348px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border bg-[#0D0B1C]/95 text-slate-100 backdrop-blur-2xl transition-all ${borderClass}`}
    >
      {/* Header */}
      <div className={`flex items-center justify-between gap-2 border-b px-3.5 py-2.5 ${headerBgClass}`}>
        <div className="flex min-w-0 items-center gap-2">
          {isRunning && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />}
          {isConfirmed && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />}
          {isHeld && <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />}
          {isError && <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />}
          <span className="truncate text-xs font-bold text-white">{state.title}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
              isConfirmed
                ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35'
                : isHeld
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35'
                  : isError
                    ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/35'
                    : 'bg-white/10 text-violet-200 ring-1 ring-violet-400/35'
            }`}
          >
            <Clock className="h-3 w-3" />
            {elapsedLabel}
          </span>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Minimize transaction status"
            title="Minimize"
            className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss transaction status"
            title="Dismiss"
            className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      {isError && state.errorInfo ? (
        <div className="space-y-2 px-3.5 py-3 text-xs">
          <div className="flex items-start gap-2">
            <span className="mt-0.5 shrink-0 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200 ring-1 ring-rose-400/35">
              {state.errorInfo.badge}
            </span>
            <p className="font-semibold leading-snug text-white">{state.errorInfo.title}</p>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-300">{state.errorInfo.reason}</p>
          <div className="rounded-xl border border-white/10 bg-[#070513] px-2.5 py-1.5 text-[11px] text-slate-300">
            <strong className="text-white">What to do next:</strong> {state.errorInfo.action}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 px-3.5 py-3">
          {/* 3 Animated Steps */}
          <ol className="space-y-2">
            {/* Step 1: Signing */}
            <li className="flex items-start gap-2.5">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold transition ${
                  step1Done
                    ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/50'
                    : step1Active
                      ? 'bg-violet-500/35 text-white ring-2 ring-violet-400/50'
                      : 'bg-white/[0.06] text-slate-500'
                }`}
              >
                {step1Done ? (
                  <Check className="h-3 w-3 stroke-[3]" />
                ) : step1Active ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  '1'
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div
                  className={`text-xs font-semibold ${
                    step1Done || step1Active ? 'text-white' : 'text-slate-500'
                  }`}
                >
                  Signing &amp; preparing
                </div>
                <div className="truncate text-[11px] text-slate-400">{state.signerLabel}</div>
              </div>
            </li>

            {/* Step 2: Confirming on Stellar Testnet */}
            <li className="flex items-start gap-2.5">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold transition ${
                  step2Done
                    ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/50'
                    : step2Active
                      ? 'bg-violet-500/35 text-white ring-2 ring-violet-400/50'
                      : 'bg-white/[0.06] text-slate-500'
                }`}
              >
                {step2Done ? (
                  <Check className="h-3 w-3 stroke-[3]" />
                ) : step2Active ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  '2'
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div
                  className={`text-xs font-semibold leading-snug ${
                    step2Done || step2Active ? 'text-white' : 'text-slate-500'
                  }`}
                >
                  {state.confirmingLabel}
                </div>
                {step2Active && (
                  <>
                    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div className="proofpay-tx-bar absolute inset-y-0 w-2/5 rounded-full bg-gradient-to-r from-violet-400 via-sky-400 to-emerald-400" />
                    </div>
                    <p className="text-[11px] leading-snug text-slate-400">
                      {state.confirmingSubtext}
                    </p>
                  </>
                )}
              </div>
            </li>

            {/* Step 3: Confirmed / Held */}
            <li className="flex items-start gap-2.5">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold transition ${
                  isConfirmed
                    ? 'bg-emerald-500/25 text-emerald-300 ring-2 ring-emerald-400/45'
                    : isHeld
                      ? 'bg-amber-500/25 text-amber-200 ring-2 ring-amber-400/45'
                      : 'bg-white/[0.06] text-slate-500'
                }`}
              >
                {isConfirmed ? (
                  <Check className="h-3 w-3 stroke-[3]" />
                ) : isHeld ? (
                  <ShieldAlert className="h-3 w-3" />
                ) : (
                  '3'
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div
                  className={`text-xs font-semibold leading-snug ${
                    isConfirmed
                      ? 'text-emerald-300'
                      : isHeld
                        ? 'text-amber-200'
                        : 'text-slate-500'
                  }`}
                >
                  {step3Done ? confirmedTitle : 'Confirmed on Stellar Testnet'}
                </div>
                {step3Done && state.explorerUrl && (
                  <a
                    href={state.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-sky-300 hover:text-sky-200 hover:underline"
                  >
                    View on StellarExpert
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </li>
          </ol>

          {/* Next Step Hint */}
          {step3Done && (state.nextStepHint || state.nextStepAction) && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                isConfirmed
                  ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                  : 'border-amber-400/30 bg-amber-500/10 text-amber-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-start gap-1.5 leading-snug">
                  <Sparkles
                    className={`mt-0.5 h-3 w-3 shrink-0 ${
                      isConfirmed ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  />
                  <span>{state.nextStepHint}</span>
                </span>
              </div>
              {state.nextStepAction && (
                <button
                  type="button"
                  onClick={() => {
                    state.nextStepAction?.onClick();
                    onDismiss();
                  }}
                  className="orbital-glow-btn mt-2 inline-flex w-full items-center justify-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold text-white transition"
                >
                  {state.nextStepAction.label}
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
