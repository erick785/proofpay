import React from 'react';
import { AlertTriangle, Check, Clock, Minus, RotateCcw, XCircle } from 'lucide-react';
import type { BountyStatus } from '../types';

interface LifecycleStepperProps {
  status: BountyStatus;
  submissionCount?: number;
  needsReview?: boolean;
  hadDispute?: boolean;
  isExpired?: boolean;
}

type StepState = 'done' | 'active' | 'warn' | 'error' | 'skipped' | 'refunded' | 'pending';

interface ComputedStep {
  key: string;
  label: string;
  state: StepState;
}

function buildSteps(
  status: BountyStatus,
  submissionCount: number,
  needsReview: boolean,
  hadDispute: boolean,
  isExpired: boolean
): ComputedStep[] {
  if (isExpired) {
    const hasPr = submissionCount > 0;
    return [
      { key: 'funded', label: 'Funded', state: 'done' },
      {
        key: 'submitted',
        label: hasPr ? 'PR Submitted' : 'No PR Submitted',
        state: hasPr ? 'done' : 'skipped',
      },
      {
        key: 'audited',
        label:
          status === 'VerifiedFailed'
            ? 'AI Rejected'
            : status === 'Disputed'
              ? 'AI Passed'
              : 'AI Audited',
        state:
          status === 'VerifiedFailed'
            ? 'error'
            : status === 'Disputed'
              ? 'done'
              : 'skipped',
      },
      {
        key: 'window',
        label: status === 'Disputed' ? 'Disputed' : 'Challenge Window',
        state: status === 'Disputed' ? 'warn' : 'skipped',
      },
      { key: 'settled', label: 'Expired', state: 'warn' },
    ];
  }

  if (status === 'Cancelled') {
    return [
      { key: 'funded', label: 'Funded', state: 'done' },
      { key: 'submitted', label: 'PR Submitted', state: 'skipped' },
      { key: 'audited', label: 'AI Audited', state: 'skipped' },
      { key: 'window', label: 'Challenge Window', state: 'skipped' },
      { key: 'settled', label: 'Cancelled', state: 'refunded' },
    ];
  }

  if (status === 'Refunded') {
    const hasPr = submissionCount > 0;
    return [
      { key: 'funded', label: 'Funded', state: 'done' },
      { key: 'submitted', label: 'PR Submitted', state: hasPr ? 'done' : 'skipped' },
      {
        key: 'audited',
        label: hadDispute ? 'AI Passed' : 'AI Audited',
        state: hadDispute ? 'done' : 'skipped',
      },
      {
        key: 'window',
        label: hadDispute ? 'Arbiter Resolved' : 'Challenge Window',
        state: hadDispute ? 'done' : 'skipped',
      },
      { key: 'settled', label: 'Refunded', state: 'refunded' },
    ];
  }

  switch (status) {
    case 'Open':
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'Awaiting PR', state: 'active' },
        { key: 'audited', label: 'AI Audited', state: 'pending' },
        { key: 'window', label: 'Challenge Window', state: 'pending' },
        { key: 'settled', label: 'Settled', state: 'pending' },
      ];
    case 'Submitted':
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'PR Submitted', state: 'done' },
        {
          key: 'audited',
          label: needsReview ? 'Needs Review' : 'Awaiting AI Audit',
          state: needsReview ? 'warn' : 'active',
        },
        { key: 'window', label: 'Challenge Window', state: 'pending' },
        { key: 'settled', label: 'Settled', state: 'pending' },
      ];
    case 'VerifiedFailed':
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'PR Submitted', state: 'done' },
        { key: 'audited', label: 'AI Rejected', state: 'error' },
        { key: 'window', label: 'Challenge Window', state: 'pending' },
        { key: 'settled', label: 'Settled', state: 'pending' },
      ];
    case 'VerifiedPassed':
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'PR Submitted', state: 'done' },
        { key: 'audited', label: 'AI Passed', state: 'done' },
        { key: 'window', label: 'Challenge Window', state: 'active' },
        { key: 'settled', label: 'Settled', state: 'pending' },
      ];
    case 'Disputed':
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'PR Submitted', state: 'done' },
        { key: 'audited', label: 'AI Passed', state: 'done' },
        { key: 'window', label: 'Disputed', state: 'warn' },
        { key: 'settled', label: 'Settled', state: 'pending' },
      ];
    case 'Released':
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'PR Submitted', state: 'done' },
        { key: 'audited', label: 'AI Passed', state: 'done' },
        {
          key: 'window',
          label: hadDispute ? 'Arbiter Resolved' : 'Window Passed',
          state: 'done',
        },
        { key: 'settled', label: 'Paid Out', state: 'done' },
      ];
    default:
      return [
        { key: 'funded', label: 'Funded', state: 'done' },
        { key: 'submitted', label: 'Awaiting PR', state: 'pending' },
        { key: 'audited', label: 'AI Audited', state: 'pending' },
        { key: 'window', label: 'Challenge Window', state: 'pending' },
        { key: 'settled', label: 'Settled', state: 'pending' },
      ];
  }
}

/**
 * Truthful branching horizontal mini-stepper integrated at the bottom of the Bounty Header card.
 */
export const LifecycleStepper: React.FC<LifecycleStepperProps> = ({
  status,
  submissionCount = 0,
  needsReview = false,
  hadDispute = false,
  isExpired = false,
}) => {
  const steps = buildSteps(status, submissionCount, needsReview, hadDispute, isExpired);

  return (
    <div className="flex flex-wrap items-center gap-y-2 border-t border-white/[0.08] pt-3">
      {steps.map((step, idx) => {
        const { state } = step;
        const dotClass =
          state === 'done'
            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/45'
            : state === 'active'
              ? 'bg-violet-500/30 text-violet-100 ring-2 ring-violet-400/50 shadow-[0_0_12px_rgba(139,92,246,0.5)]'
              : state === 'warn'
                ? 'bg-amber-500/20 text-amber-200 ring-2 ring-amber-400/45'
                : state === 'error'
                  ? 'bg-rose-500/20 text-rose-200 ring-2 ring-rose-400/45'
                  : state === 'refunded'
                    ? 'bg-white/10 text-slate-200 ring-1 ring-white/25'
                    : state === 'skipped'
                      ? 'border border-dashed border-white/15 bg-white/[0.03] text-slate-500'
                      : 'bg-white/[0.05] text-slate-500';

        return (
          <React.Fragment key={step.key}>
            <div className="inline-flex items-center gap-1.5">
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${dotClass}`}
              >
                {state === 'done' ? (
                  <Check className="h-3 w-3" />
                ) : state === 'warn' ? (
                  <AlertTriangle className="h-3 w-3" />
                ) : state === 'error' ? (
                  <XCircle className="h-3 w-3" />
                ) : state === 'active' ? (
                  <Clock className="h-3 w-3" />
                ) : state === 'refunded' ? (
                  <RotateCcw className="h-3 w-3" />
                ) : state === 'skipped' ? (
                  <Minus className="h-3 w-3" />
                ) : (
                  idx + 1
                )}
              </span>
              <span
                className={`text-xs font-medium ${
                  state === 'pending' || state === 'skipped'
                    ? 'text-slate-500'
                    : state === 'active'
                      ? 'font-semibold text-violet-200'
                      : state === 'warn'
                        ? 'font-semibold text-amber-200'
                        : state === 'error'
                          ? 'font-semibold text-rose-300'
                          : 'text-slate-200'
                }`}
              >
                {step.label}
              </span>
            </div>
            {idx < steps.length - 1 && (
              <div
                className={`mx-2.5 hidden h-px flex-1 sm:block ${
                  state === 'done' ? 'bg-emerald-400/35' : 'bg-white/10'
                }`}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
