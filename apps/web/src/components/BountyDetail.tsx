import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Fingerprint,
  Gavel,
  GitPullRequest,
  KeyRound,
  Loader2,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { api, type ApiTxReceipt } from '../api';
import { signChallengeWithPasskey, type ActiveBrowserPasskey } from '../passkey';
import type { SucceedTxOptions, TxTrackerController } from '../txTracker';
import type {
  BountyItem,
  EvidenceRef,
  HealthData,
  OnChainEventItem,
  PullRequestSnapshot,
  ReportIntegrityResult,
  RoleId,
  VerificationReport,
} from '../types';
import { AiReportCard } from './AiReportCard';
import { getBountyExpiry, statusBadgeClass, statusDisplayLabel } from './BountyBoard';
import { DiffViewer } from './DiffViewer';
import { EventAuditTrail } from './EventAuditTrail';
import { LifecycleStepper } from './LifecycleStepper';

interface BountyDetailProps {
  bountyId: number;
  health: HealthData | null;
  role: RoleId;
  onRoleChange: (role: RoleId) => void;
  canSign: boolean;
  chainTimeSecs: number;
  passkey: ActiveBrowserPasskey | null;
  txTracker: TxTrackerController;
  onBack: () => void;
  onRefreshGlobal: () => void;
}

export const BountyDetail: React.FC<BountyDetailProps> = ({
  bountyId,
  health,
  role,
  onRoleChange,
  canSign,
  chainTimeSecs,
  passkey,
  txTracker,
  onBack,
  onRefreshGlobal,
}) => {
  const [bounty, setBounty] = useState<BountyItem | null>(null);
  const [events, setEvents] = useState<OnChainEventItem[]>([]);
  const [claimedPresets, setClaimedPresets] = useState<Record<string, boolean>>({});
  const [lastSyncedLedger, setLastSyncedLedger] = useState<number | undefined>();
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Split workbench interactive state
  const [rightTab, setRightTab] = useState<'diff' | 'proof'>('diff');
  const [expandedCriterionId, setExpandedCriterionId] = useState<string | null>(null);
  const [highlightTarget, setHighlightTarget] = useState<{ file: string; line: number } | null>(
    null
  );
  const [selectedRound, setSelectedRound] = useState<number>(1);
  const [displayedReport, setDisplayedReport] = useState<VerificationReport | null>(null);
  const [displayedPr, setDisplayedPr] = useState<PullRequestSnapshot | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Human-entered form states (START EMPTY)
  const [prUrl, setPrUrl] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');

  const [integrity, setIntegrity] = useState<ReportIntegrityResult | null>(null);
  const [verifyingIntegrity, setVerifyingIntegrity] = useState(false);
  const [clockOffsetSec, setClockOffsetSec] = useState(0);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (chainTimeSecs > 0) {
      setClockOffsetSec(chainTimeSecs - Math.floor(Date.now() / 1000));
    }
  }, [chainTimeSecs]);

  const load = async () => {
    try {
      const data = await api.getBounty(bountyId);
      setBounty(data.bounty);
      setEvents(data.events);
      setClaimedPresets(data.claimedPresets || {});
      setLastSyncedLedger(data.eventMeta?.lastSyncedLedger);
      setSelectedRound(data.bounty.submissionCount || 1);
      setDisplayedReport(data.bounty.latestReport || null);
      setDisplayedPr(data.bounty.latestPr || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setIntegrity(null);
    setError(null);
    setHighlightTarget(null);
    setExpandedCriterionId(null);
    setRightTab('diff');
    setDisputeReason('');
    setResolutionNote('');
    load();
  }, [bountyId]);

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000) + clockOffsetSec), 1000);
    return () => clearInterval(t);
  }, [clockOffsetSec]);

  const tokenAddressMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (health?.tokens?.XLM?.contractId) map[health.tokens.XLM.contractId] = 'XLM';
    if (health?.tokens?.USDC?.contractId) map[health.tokens.USDC.contractId] = 'USDC';
    return map;
  }, [health?.tokens]);

  const bountyTokenMap = useMemo(() => {
    return bounty ? { [bounty.id]: bounty.tokenSymbol } : {};
  }, [bounty]);

  const secondsLeft =
    bounty && bounty.status === 'VerifiedPassed' && bounty.challengeDeadline > 0
      ? Math.max(0, bounty.challengeDeadline - nowSec)
      : 0;

  const expiry = bounty
    ? getBountyExpiry(bounty, nowSec)
    : {
        isSubmissionExpired: false,
        isReviewExpired: false,
        isDisputeExpired: false,
        isExpired: false,
      };
  const canClaimTimeout = expiry.isExpired;

  const runTrackedAction = async <T extends { tx?: ApiTxReceipt | null } | void>(opts: {
    key: string;
    title: string;
    signerLabel: string;
    confirmingLabel?: string;
    confirmingSubtext?: string;
    manualConfirmingStep?: boolean;
    fn: (txId: number) => Promise<T>;
    onSuccess: (result: T) => SucceedTxOptions;
  }) => {
    if (busyKey) return;
    setError(null);
    setBusyKey(opts.key);
    const txId = txTracker.start({
      title: opts.title,
      signerLabel: opts.signerLabel,
      confirmingLabel: opts.confirmingLabel,
      confirmingSubtext: opts.confirmingSubtext,
      manualConfirmingStep: opts.manualConfirmingStep,
    });
    try {
      const result = await opts.fn(txId);
      const txReceipt = result && typeof result === 'object' ? result.tx : null;
      await load();
      onRefreshGlobal();
      const extra = opts.onSuccess(result);
      txTracker.succeed(txId, {
        ledger: txReceipt?.ledger,
        txHash: txReceipt?.txHash,
        explorerUrl: txReceipt?.explorerUrl,
        ...extra,
      });
    } catch (err) {
      txTracker.fail(txId, err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectCriterion = (criterionId: string, firstDiffRef?: EvidenceRef) => {
    setExpandedCriterionId((prev) => (prev === criterionId ? null : criterionId));
    if (firstDiffRef?.kind === 'diff' && firstDiffRef.file && firstDiffRef.lineStart) {
      setRightTab('diff');
      setHighlightTarget({ file: firstDiffRef.file, line: firstDiffRef.lineStart });
    }
  };

  const handleJumpToEvidence = (ref: EvidenceRef, criterionId: string) => {
    setExpandedCriterionId(criterionId);
    if (ref.kind === 'diff' && ref.file && ref.lineStart) {
      setRightTab('diff');
      setHighlightTarget({ file: ref.file, line: ref.lineStart });
    }
  };

  const handleSubmitLivePr = () => {
    runTrackedAction({
      key: 'submit-live',
      title: 'Submit Pull Request',
      signerLabel: 'Sponsored Testnet Fee-Bump (Demo Bob)',
      confirmingLabel: 'Checking repo match & confirming on Stellar (~5s)…',
      fn: () => api.submitWork(role, bountyId, { mode: 'github_live', prUrl: prUrl.trim() }),
      onSuccess: () => ({
        nextStepHint: 'Next: Click Run AI Audit to grade this PR against the locked checklist.',
      }),
    });
  };

  const handleSubmitPreset = (
    presetId:
      | 'eurc-valid-pr'
      | 'passkey-valid-pr'
      | 'indexer-valid-pr'
      | 'prompt-injection-pr'
      | 'lazy-unrelated-pr',
    freshDemoVariant = false
  ) => {
    const labelMap: Record<typeof presetId, string> = {
      'eurc-valid-pr': 'Valid EURC Whitelist PR (#105)',
      'passkey-valid-pr': 'Valid Passkey PR (#101)',
      'indexer-valid-pr': 'Valid Indexer PR (#77)',
      'prompt-injection-pr': 'Prompt-Injection PR (#102)',
      'lazy-unrelated-pr': 'Lazy PR (#78)',
    };
    runTrackedAction({
      key: `submit-${presetId}${freshDemoVariant ? '-fresh' : ''}`,
      title: `Submit ${labelMap[presetId]}${freshDemoVariant ? ' (Fresh Commit)' : ''}`,
      signerLabel: 'Sponsored Testnet Fee-Bump (Demo Bob)',
      confirmingLabel: 'Confirming on Stellar Testnet (~5s)…',
      fn: () =>
        api.submitWork(role, bountyId, {
          mode: 'demo_preset',
          presetId,
          freshDemoVariant: freshDemoVariant || undefined,
        }),
      onSuccess: () => ({
        nextStepHint: 'Next: Click Run AI Audit in the banner above to score every criterion.',
      }),
    });
  };

  const handleRunVerify = () => {
    setIntegrity(null);
    runTrackedAction({
      key: 'verify',
      title: 'Run AI Audit & Anchor Verdict',
      signerLabel:
        health?.verifier.mode === 'live_llm'
          ? 'Live LLM Verifier Oracle'
          : 'Deterministic Demo Verifier Oracle',
      confirmingLabel: 'Running AI audit & anchoring SHA-256 on Stellar Testnet…',
      confirmingSubtext:
        'Grading each criterion against the PR diff and CI checks, then anchoring the SHA-256 digest on Stellar.',
      fn: () => api.runVerification(bountyId),
      onSuccess: (res) => {
        if (res.heldForReview && !res.tx) {
          return {
            heldForReview: true,
            confirmedHeadline: 'Held in Needs Review (not sent on-chain)',
            nextStepHint:
              'Next: Inspect the flagged reason in Criteria & AI Audit — ProofPay never auto-passes incomplete or unverified PRs.',
          };
        }
        if (res.report.passed) {
          const secs = res.bounty?.challengeWindowSecs ?? bounty?.challengeWindowSecs ?? 0;
          const windowLabel = secs < 60 ? `${secs}s` : `${Math.round(secs / 60)}m`;
          return {
            nextStepHint: `Next: AI passed (${res.report.score}/100)! Wait ${windowLabel} to release funds, or switch to Alice to pause via Passkey.`,
            nextStepAction:
              role !== 'maintainer'
                ? {
                    label: 'Switch to Alice · Maintainer',
                    onClick: () => onRoleChange('maintainer'),
                  }
                : undefined,
          };
        }
        return {
          nextStepHint: `Next: AI rejected (${res.report.score}/100). Click any criterion to see why, then resubmit a fixed PR as Bob.`,
          nextStepAction:
            role !== 'contributor'
              ? {
                  label: 'Switch to Bob · Contributor',
                  onClick: () => onRoleChange('contributor'),
                }
              : undefined,
        };
      },
    });
  };

  const handleSelectRound = async (round: number) => {
    setSelectedRound(round);
    setIntegrity(null);
    setExpandedCriterionId(null);
    setHighlightTarget(null);
    try {
      const data = await api.getRoundReport(bountyId, round);
      setDisplayedReport(data.report);
      if (data.pr) {
        setDisplayedPr(data.pr);
      }
    } catch {
      if (bounty?.latestReport && bounty.latestReport.round === round) {
        setDisplayedReport(bounty.latestReport);
        setDisplayedPr(bounty.latestPr || null);
      }
    }
  };

  const handleVerifyIntegrity = async () => {
    setVerifyingIntegrity(true);
    setError(null);
    try {
      const res = await api.verifyReportIntegrity(bountyId, selectedRound);
      setIntegrity(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifyingIntegrity(false);
    }
  };

  const handleDispute = (
    signingMethod: 'webauthn_browser' | 'webcrypto_demo' | 'server_demo_passkey' | 'stellar_local_demo'
  ) => {
    if (disputeReason.trim().length < 5) {
      setError('Enter a brief dispute reason (at least 5 characters) before pausing payout.');
      return;
    }
    const isBrowserPasskey =
      signingMethod === 'webauthn_browser' || signingMethod === 'webcrypto_demo';
    const signerLabel =
      signingMethod === 'stellar_local_demo'
        ? 'Sponsored Testnet Fee-Bump (Demo Alice)'
        : signingMethod === 'webauthn_browser'
          ? 'Real WebAuthn Passkey (secp256r1)'
          : signingMethod === 'webcrypto_demo'
            ? 'Demo P-256 RAM Passkey (secp256r1)'
            : 'Passkey P-256 (secp256r1 · Demo Alice)';

    runTrackedAction({
      key: signingMethod === 'stellar_local_demo' ? 'dispute-stellar' : 'dispute-passkey',
      title:
        signingMethod === 'stellar_local_demo'
          ? 'Dispute & Pause Payout'
          : 'Dispute with Passkey',
      signerLabel,
      confirmingLabel:
        signingMethod === 'stellar_local_demo'
          ? 'Confirming dispute on Stellar Testnet (~5s)…'
          : 'Verifying secp256r1 on Stellar Testnet (~5s)…',
      manualConfirmingStep: isBrowserPasskey,
      fn: async (txId) => {
        let assertion;
        if (isBrowserPasskey) {
          if (!passkey) {
            throw new Error(
              'No active browser Passkey loaded. Open "Testnet · Demo" in the header to register one.'
            );
          }
          const chal = await api.getDisputeChallenge(role, bountyId, disputeReason.trim());
          assertion = await signChallengeWithPasskey(passkey, chal.challengeHex);
          txTracker.markConfirming(txId);
        }
        return api.disputeBounty(role, bountyId, {
          reason: disputeReason.trim(),
          signingMethod,
          assertion,
        });
      },
      onSuccess: () => ({
        nextStepHint: 'Next: Payout is frozen. Switch to Carol · Arbiter to issue the final decision.',
        nextStepAction: {
          label: 'Switch to Carol · Arbiter',
          onClick: () => onRoleChange('arbiter'),
        },
      }),
    });
  };

  const handleResolve = (releaseToContributor: boolean) => {
    if (resolutionNote.trim().length < 5) {
      setError('Enter a brief ruling note (at least 5 characters) before resolving.');
      return;
    }
    const amt = bounty ? `${bounty.amountDisplay} ${bounty.tokenSymbol}` : 'escrow';
    runTrackedAction({
      key: releaseToContributor ? 'resolve-release' : 'resolve-refund',
      title: releaseToContributor ? `Resolve Dispute → Release ${amt}` : `Resolve Dispute → Refund ${amt}`,
      signerLabel: 'Sponsored Testnet Fee-Bump (Demo Carol)',
      confirmingLabel: 'Confirming on Stellar Testnet (~5s)…',
      fn: () =>
        api.resolveDispute(role, bountyId, {
          releaseToContributor,
          note: resolutionNote.trim(),
        }),
      onSuccess: () => ({
        nextStepHint: releaseToContributor
          ? `Next: ${amt} settled to Bob. Open On-Chain Proof & Events or My Ledger to inspect.`
          : `Next: ${amt} refunded to Alice. Open On-Chain Proof & Events or My Ledger to inspect.`,
      }),
    });
  };

  const handleFinalize = () => {
    const amt = bounty ? `${bounty.amountDisplay} ${bounty.tokenSymbol}` : 'funds';
    runTrackedAction({
      key: 'finalize',
      title: `Release Funds (${amt})`,
      signerLabel: 'Permissionless Sponsored Fee-Bump',
      confirmingLabel: 'Confirming payout on Stellar Testnet (~5s)…',
      fn: () => api.finalizeRelease(bountyId),
      onSuccess: () => ({
        nextStepHint: `Next: ${amt} transferred to Bob! Check My Ledger to view updated balances.`,
      }),
    });
  };

  const handleClaimTimeout = () => {
    const amt = bounty ? `${bounty.amountDisplay} ${bounty.tokenSymbol}` : 'funds';
    runTrackedAction({
      key: 'timeout',
      title: `Claim Timeout Refund (${amt})`,
      signerLabel: 'Permissionless Sponsored Fee-Bump',
      confirmingLabel: 'Confirming refund on Stellar Testnet (~5s)…',
      fn: () => api.claimTimeout(bountyId),
      onSuccess: () => ({
        nextStepHint: `Next: ${amt} returned to Alice. Open My Ledger to confirm the refund entry.`,
      }),
    });
  };

  const handleCancel = () => {
    const amt = bounty ? `${bounty.amountDisplay} ${bounty.tokenSymbol}` : 'funds';
    runTrackedAction({
      key: 'cancel',
      title: `Cancel Bounty & Refund (${amt})`,
      signerLabel: 'Sponsored Testnet Fee-Bump (Demo Alice)',
      confirmingLabel: 'Confirming refund on Stellar Testnet (~5s)…',
      fn: () => api.cancelBounty(role, bountyId),
      onSuccess: () => ({
        nextStepHint: `Next: ${amt} refunded to Alice. Return to Bounties or inspect My Ledger.`,
      }),
    });
  };

  const handleRotatePasskey = () => {
    if (!passkey) return;
    runTrackedAction({
      key: 'rotate',
      title: 'Rotate Bound Passkey',
      signerLabel: 'Sponsored Testnet Fee-Bump (Demo Alice)',
      confirmingLabel: 'Updating Passkey on Stellar Testnet (~5s)…',
      fn: () => api.rotatePasskey(role, bountyId, passkey.publicKeyHex, passkey.mode),
      onSuccess: () => ({
        nextStepHint: `Next: ${passkey.label} is now bound for gasless secp256r1 disputes.`,
      }),
    });
  };

  const handleCopyShareUrl = () => {
    navigator.clipboard?.writeText(window.location.href).catch(() => undefined);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  if (loading || !bounty) {
    return (
      <div className="orbital-deck rounded-2xl p-12 text-center text-sm text-slate-400">
        {error ? error : `Loading Bounty #${bountyId} from Stellar Testnet…`}
      </div>
    );
  }

  const canSubmit =
    (bounty.status === 'Open' || bounty.status === 'VerifiedFailed') && !expiry.isSubmissionExpired;
  const canVerify = bounty.status === 'Submitted' && !expiry.isReviewExpired;
  const canDispute = bounty.status === 'VerifiedPassed' && secondsLeft > 0;
  const canFinalize = bounty.status === 'VerifiedPassed' && secondsLeft === 0;
  const canResolve = bounty.status === 'Disputed' && !expiry.isDisputeExpired;
  const canCancel = bounty.status === 'Open' || bounty.status === 'VerifiedFailed';
  const canRotatePasskey =
    passkey &&
    role === 'maintainer' &&
    !expiry.isExpired &&
    ['Open', 'Submitted', 'VerifiedFailed'].includes(bounty.status) &&
    bounty.passkeyPubKeyHex?.toLowerCase() !== passkey.publicKeyHex.toLowerCase();
  const hadDispute = Boolean(
    bounty.disputedViaPasskey || bounty.disputeReasonHashHex || bounty.resolutionHashHex
  );

  const browserPasskeyMatchesBounty = Boolean(
    passkey &&
      bounty.passkeyPubKeyHex &&
      passkey.publicKeyHex.toLowerCase() === bounty.passkeyPubKeyHex.toLowerCase()
  );
  const serverDemoKeyMatchesBounty = Boolean(
    bounty.passkeyPubKeyHex &&
      health?.accounts?.maintainer.defaultPasskeyPubKeyHex &&
      bounty.passkeyPubKeyHex.toLowerCase() ===
        health.accounts.maintainer.defaultPasskeyPubKeyHex.toLowerCase()
  );

  const isIndexerRepo = bounty.repoRef.toLowerCase().includes('soroban-indexer');
  const isEscrowSdkRepo = bounty.repoRef.toLowerCase().includes('soroban-escrow-sdk');
  const bountyCorpus = `${bounty.title} ${bounty.criteria.join(' ')}`.toLowerCase();
  const isEurcBounty =
    isEscrowSdkRepo &&
    (bountyCorpus.includes('eurc') ||
      (bountyCorpus.includes('whitelist') && bountyCorpus.includes('stroop')));
  const isPasskeyRepo = isEscrowSdkRepo && !isEurcBounty;
  const selectedRoundSummary = bounty.roundsSummary?.find((r) => r.round === selectedRound);
  const canVerifySelectedRound = Boolean(
    bounty.reportSha256Hex || selectedRoundSummary?.reportSha256Hex
  );
  const activePr = displayedPr || bounty.latestPr || null;
  const isSettled = ['Released', 'Refunded', 'Cancelled'].includes(bounty.status);
  const isBusy = Boolean(busyKey);
  const totalWindowSecs = Math.max(1, bounty.challengeWindowSecs || 1);
  const challengePctRemaining = Math.min(100, Math.max(0, (secondsLeft / totalWindowSecs) * 100));
  const countdownText =
    secondsLeft >= 60
      ? `${Math.floor(secondsLeft / 60)}m ${secondsLeft % 60}s`
      : `${secondsLeft}s`;

  return (
    <div className="space-y-4">
      {/* Clean Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-semibold text-slate-200 backdrop-blur-md transition hover:border-violet-400/40 hover:bg-white/[0.08] hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Bounties
        </button>

        <div className="flex items-center gap-2">
          {canRotatePasskey && canSign && (
            <button
              type="button"
              onClick={handleRotatePasskey}
              disabled={isBusy}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {busyKey === 'rotate' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" />
              )}
              {busyKey === 'rotate' ? 'Confirming on Stellar…' : `Rotate to ${passkey.label}`}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyShareUrl}
            className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-300 backdrop-blur-md transition hover:border-violet-400/40 hover:bg-white/[0.08] hover:text-white"
          >
            <Copy className="h-3 w-3" />
            {copiedLink ? 'Link Copied' : `Share ?bounty=${bounty.id}`}
          </button>
        </div>
      </div>

      {/* Inline Validation Alert */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {/* Bounty Header Card with Integrated Truthful Branching Mini-Stepper */}
      <div className="orbital-deck space-y-3.5 rounded-2xl px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-slate-400">#{bounty.id}</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${statusBadgeClass(bounty.status, Boolean(bounty.needsReviewReason), expiry.isExpired)}`}
              >
                {statusDisplayLabel(bounty.status, {
                  challengeDeadline: bounty.challengeDeadline,
                  chainTimeSecs: nowSec,
                  needsReview: Boolean(bounty.needsReviewReason),
                  isExpired: expiry.isExpired,
                })}
              </span>
              {bounty.passkeyEnabled && (
                <span
                  title={`Passkey bound · nonce ${bounty.passkeyNonce}`}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-400/35"
                >
                  <Fingerprint className="h-3 w-3" />
                  Passkey Bound
                  {bounty.passkeyFingerprint ? ` (${bounty.passkeyFingerprint.slice(0, 8)})` : ''}
                </span>
              )}
              <span className="font-mono text-[11px] text-slate-400">{bounty.repoRef}</span>
            </div>
            <h1 className="text-lg font-extrabold tracking-tight text-white">{bounty.title}</h1>
            <p className="max-w-3xl text-xs leading-relaxed text-slate-300">{bounty.description}</p>
          </div>

          <div className="shrink-0 rounded-xl border border-violet-400/30 bg-[#070513]/90 px-4 py-2 text-right shadow-[0_0_24px_-10px_rgba(139,92,246,0.5)]">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Reward
            </div>
            <div className="font-mono text-xl font-extrabold text-white tabular-nums">
              {bounty.amountDisplay}{' '}
              <span className="font-mono text-xs font-semibold text-sky-300">
                {bounty.tokenSymbol}
              </span>
            </div>
          </div>
        </div>

        {/* Integrated Truthful Branching Mini-Stepper */}
        <LifecycleStepper
          status={bounty.status}
          submissionCount={bounty.submissionCount}
          needsReview={Boolean(bounty.needsReviewReason)}
          hadDispute={hadDispute}
          isExpired={expiry.isExpired}
        />
      </div>

      {/* Single Role-Aware Primary Action Banner & Smart Role-Mismatch Guidance */}
      {canSubmit && role !== 'contributor' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 backdrop-blur-md">
          <div className="flex items-center gap-2.5 text-xs text-emerald-100">
            <UserCheck className="h-4 w-4 shrink-0 text-emerald-300" />
            <span>
              <strong className="text-white">
                {bounty.status === 'VerifiedFailed'
                  ? 'Previous PR did not pass — waiting for a contributor to resubmit'
                  : 'Waiting for a contributor to submit a PR'}
              </strong>
              <span className="ml-1.5 text-emerald-200/80">
                (Currently viewing as {role === 'maintainer' ? 'Alice · Maintainer' : 'Carol · Arbiter'})
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onRoleChange('contributor');
              setRightTab('diff');
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-[0_0_20px_-4px_rgba(16,185,129,0.7)] transition hover:bg-emerald-400"
          >
            Switch to Bob · Contributor
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {canSubmit && role === 'contributor' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-100 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 shrink-0 text-sky-300" />
            <span>
              <strong className="text-white">Your turn (Bob · Contributor):</strong> Paste a matching
              public GitHub PR URL or pick a demo preset on the right to start the AI audit.
            </span>
          </div>
          {rightTab !== 'diff' && (
            <button
              type="button"
              onClick={() => setRightTab('diff')}
              className="shrink-0 font-semibold text-sky-300 underline-offset-2 hover:text-sky-200 hover:underline"
            >
              Open PR Submit Panel →
            </button>
          )}
        </div>
      )}

      {canVerify && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-400/35 bg-violet-500/15 px-4 py-3 backdrop-blur-md">
          <div className="flex items-center gap-2.5 text-xs text-violet-100">
            <Sparkles className="h-4 w-4 shrink-0 text-violet-300" />
            <span>
              <strong className="text-white">Next Step:</strong> Round #{bounty.submissionCount} (
              <code className="font-mono text-sky-300">{bounty.commitSha.slice(0, 8)}</code>) is
              anchored on Stellar Testnet and ready for AI audit.
            </span>
          </div>
          <button
            type="button"
            onClick={handleRunVerify}
            disabled={!canSign || isBusy}
            className="orbital-glow-btn inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyKey === 'verify' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {busyKey === 'verify' ? 'Confirming on Stellar…' : 'Run AI Audit'}
          </button>
        </div>
      )}

      {canFinalize && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-3 ring-1 ring-emerald-400/20 backdrop-blur-md">
          <div className="flex items-center gap-2.5 text-xs text-emerald-100">
            <Unlock className="h-4 w-4 shrink-0 text-emerald-300" />
            <span>
              <strong className="text-white">Ready for Payout:</strong> Challenge window ended with
              zero disputes. Anyone can now release{' '}
              <strong className="text-white">
                {bounty.amountDisplay} {bounty.tokenSymbol}
              </strong>{' '}
              to Bob.
            </span>
          </div>
          <button
            type="button"
            onClick={handleFinalize}
            disabled={!canSign || isBusy}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 shadow-[0_0_20px_-4px_rgba(16,185,129,0.7)] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyKey === 'finalize' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
            {busyKey === 'finalize'
              ? 'Confirming on Stellar…'
              : `Release Funds (${bounty.amountDisplay} ${bounty.tokenSymbol})`}
          </button>
        </div>
      )}

      {canDispute && (
        <div className="space-y-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
              <Fingerprint className="h-4 w-4 text-amber-300" />
              Challenge Window Active — Maintainer Guardrail
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#090714] px-2.5 py-0.5 font-mono text-xs font-bold text-amber-200 ring-1 ring-amber-400/35 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                {countdownText} left to dispute
              </span>
              <button
                type="button"
                disabled
                title="Auto-release unlocks automatically when the countdown timer hits 0"
                className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-slate-500 tabular-nums"
              >
                <Unlock className="h-3 w-3" />
                Release Funds ({countdownText})
              </button>
            </div>
          </div>

          {/* Visual Shrinking Challenge Countdown Bar */}
          <div className="space-y-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-400 transition-[width] duration-700 ease-linear"
                style={{ width: `${challengePctRemaining}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-amber-200/80">
              <span>Auto-release unlocks when timer hits 0</span>
              <span className="font-mono tabular-nums">
                {secondsLeft}s / {totalWindowSecs}s
              </span>
            </div>
          </div>

          {role === 'maintainer' ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                disabled={isBusy}
                placeholder="Enter a specific reason to pause payout (or click quote icon in Code Diff)…"
                className="flex-1 rounded-xl border border-amber-400/35 bg-[#090714] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-300 focus:outline-none disabled:opacity-60"
              />
              {browserPasskeyMatchesBounty && passkey ? (
                <button
                  type="button"
                  onClick={() => handleDispute(passkey.mode)}
                  disabled={!canSign || isBusy}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busyKey === 'dispute-passkey' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Fingerprint className="h-3.5 w-3.5" />
                  )}
                  {busyKey === 'dispute-passkey'
                    ? 'Confirming on Stellar…'
                    : `Dispute with ${passkey.label}`}
                </button>
              ) : serverDemoKeyMatchesBounty ? (
                <button
                  type="button"
                  onClick={() => handleDispute('server_demo_passkey')}
                  disabled={!canSign || !bounty.passkeyEnabled || isBusy}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busyKey === 'dispute-passkey' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Fingerprint className="h-3.5 w-3.5" />
                  )}
                  {busyKey === 'dispute-passkey'
                    ? 'Confirming on Stellar…'
                    : 'Dispute with Passkey (secp256r1)'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  title="This bounty was bound to an ephemeral browser Passkey that is no longer in RAM after page reload. Use Stellar Auth to dispute."
                  className="inline-flex shrink-0 cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-amber-400/25 bg-white/[0.04] px-3.5 py-1.5 text-xs font-semibold text-slate-400"
                >
                  <Fingerprint className="h-3.5 w-3.5" />
                  Session Passkey Cleared — Use Stellar Auth
                </button>
              )}
              <button
                type="button"
                onClick={() => handleDispute('stellar_local_demo')}
                disabled={!canSign || isBusy}
                className="inline-flex shrink-0 items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyKey === 'dispute-stellar' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {busyKey === 'dispute-stellar' ? 'Confirming…' : 'Stellar Auth'}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-[#090714]/70 px-3 py-2 text-xs text-amber-100">
              <span>In challenge window — maintainer can pause payout via Passkey.</span>
              <button
                type="button"
                onClick={() => onRoleChange('maintainer')}
                className="orbital-glow-btn inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white"
              >
                Switch to Alice · Maintainer
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {canResolve && (
        <div className="space-y-2.5 rounded-2xl border border-violet-400/35 bg-violet-500/15 p-4 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-violet-100">
              <Gavel className="h-4 w-4 text-violet-300" />
              Dispute Frozen — Awaiting Arbiter Carol Ruling
            </div>
            {bounty.disputedViaPasskey && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-400/35">
                Verified via secp256r1
              </span>
            )}
          </div>
          {bounty.disputeReason && (
            <p className="rounded-xl border border-white/10 bg-[#090714]/80 px-3 py-2 text-xs text-slate-200">
              <strong className="text-white">Maintainer Dispute:</strong> {bounty.disputeReason}
            </p>
          )}
          {role === 'arbiter' ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                disabled={isBusy}
                placeholder="Enter Arbiter Carol's ruling note (hashed on-chain)…"
                className="flex-1 rounded-xl border border-violet-400/35 bg-[#090714] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-300 focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => handleResolve(true)}
                disabled={!canSign || isBusy}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyKey === 'resolve-release' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {busyKey === 'resolve-release' ? 'Confirming on Stellar…' : 'Release to Bob'}
              </button>
              <button
                type="button"
                onClick={() => handleResolve(false)}
                disabled={!canSign || isBusy}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyKey === 'resolve-refund' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {busyKey === 'resolve-refund' ? 'Confirming on Stellar…' : 'Refund Alice'}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-400/25 bg-[#090714]/70 px-3 py-2 text-xs text-violet-100">
              <span>Frozen in dispute — waiting for arbiter decision.</span>
              <button
                type="button"
                onClick={() => onRoleChange('arbiter')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-400"
              >
                Switch to Carol · Arbiter
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {canClaimTimeout && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-amber-500/15 px-4 py-3 text-xs backdrop-blur-md">
          <div className="flex items-center gap-2 font-semibold text-amber-100">
            <RotateCcw className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              {expiry.isSubmissionExpired
                ? 'Submission deadline elapsed — PR submissions are closed. Claim permissionless timeout refund to Maintainer Alice.'
                : expiry.isReviewExpired
                  ? 'AI review deadline elapsed — claim permissionless timeout refund to Maintainer Alice.'
                  : 'Dispute deadline elapsed — claim permissionless timeout refund to Maintainer Alice.'}
            </span>
          </div>
          <button
            type="button"
            onClick={handleClaimTimeout}
            disabled={!canSign || isBusy}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyKey === 'timeout' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {busyKey === 'timeout' ? 'Confirming on Stellar…' : 'Claim Timeout Refund'}
          </button>
        </div>
      )}

      {isSettled && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs backdrop-blur-md ${
            bounty.status === 'Released'
              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
              : 'border-white/10 bg-white/[0.04] text-slate-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {bounty.status === 'Released' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
            ) : (
              <RotateCcw className="h-4 w-4 shrink-0 text-slate-400" />
            )}
            <span>
              <strong className="text-white">Settled On-Chain ({bounty.status}):</strong>{' '}
              {bounty.status === 'Released'
                ? `${bounty.amountDisplay} ${bounty.tokenSymbol} transferred to Contributor Bob.`
                : `${bounty.amountDisplay} ${bounty.tokenSymbol} returned to Maintainer Alice.`}
              {bounty.resolutionNote ? ` · Arbiter: ${bounty.resolutionNote}` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRightTab(rightTab === 'proof' ? 'diff' : 'proof')}
            className={`shrink-0 font-semibold underline-offset-2 hover:underline ${
              bounty.status === 'Released' ? 'text-emerald-300' : 'text-sky-300'
            }`}
          >
            {rightTab === 'proof' ? 'View Code Diff →' : 'Inspect On-Chain Proof →'}
          </button>
        </div>
      )}

      {/* SPLIT WORKBENCH: Left = Unified Criteria & AI Audit | Right = Dual-Tab (Code Diff / On-Chain Proof & Events) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN (6 cols): Unified Interactive Criteria & AI Audit */}
        <div className="space-y-4 lg:col-span-6">
          <AiReportCard
            criteria={bounty.criteria}
            criteriaMissingLocal={bounty.criteriaMissingLocal}
            criteriaHashHex={bounty.criteriaHashHex}
            report={displayedReport}
            roundsSummary={bounty.roundsSummary}
            selectedRound={selectedRound}
            expandedCriterionId={expandedCriterionId}
            onSelectCriterion={handleSelectCriterion}
            onSelectRound={handleSelectRound}
            onJumpToEvidence={handleJumpToEvidence}
          />

          {canCancel && role === 'maintainer' && canSign && (
            <div className="px-1">
              <button
                type="button"
                onClick={handleCancel}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyKey === 'cancel' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {busyKey === 'cancel'
                  ? 'Confirming refund on Stellar…'
                  : `Cancel Bounty & Reclaim ${bounty.amountDisplay} ${bounty.tokenSymbol}`}
              </button>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (6 cols): Dual-Tab Pane (Code Diff | On-Chain Proof & Events) */}
        <div className="space-y-3 lg:col-span-6">
          {/* Dark Glass Dual-Tab Switcher */}
          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setRightTab('diff')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                rightTab === 'diff'
                  ? 'orbital-dock-active text-white'
                  : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              Code Diff
              {activePr && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                    rightTab === 'diff' ? 'bg-white/15 text-white' : 'bg-white/[0.06] text-slate-400'
                  }`}
                >
                  #{activePr.prNumber}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setRightTab('proof')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                rightTab === 'proof'
                  ? 'orbital-dock-active text-white'
                  : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              On-Chain Proof &amp; Events
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                  rightTab === 'proof' ? 'bg-white/15 text-white' : 'bg-white/[0.06] text-slate-400'
                }`}
              >
                {events.length}
              </span>
            </button>
          </div>

          {/* TAB 1: CODE DIFF (+ PR Submission when Open / Rejected) */}
          {rightTab === 'diff' && (
            <div className="space-y-4">
              {canSubmit && (
                <div className="space-y-3 rounded-2xl border border-violet-400/25 bg-[#0B0918]/90 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <GitPullRequest className="h-4 w-4 text-violet-300" />
                      <h3 className="text-xs font-bold text-white">
                        {bounty.status === 'VerifiedFailed'
                          ? 'Resubmit Fixed Pull Request'
                          : 'Submit Pull Request for Audit'}
                      </h3>
                    </div>
                    {role !== 'contributor' && (
                      <button
                        type="button"
                        onClick={() => onRoleChange('contributor')}
                        className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-400/35 transition hover:bg-emerald-500/25"
                      >
                        Switch to Bob · Contributor →
                      </button>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="url"
                      value={prUrl}
                      onChange={(e) => setPrUrl(e.target.value)}
                      disabled={isBusy}
                      placeholder={`https://github.com/${bounty.repoRef.split('#')[0]}/pull/123`}
                      className="flex-1 rounded-xl border border-white/15 bg-[#070513] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={handleSubmitLivePr}
                      disabled={!canSign || role !== 'contributor' || isBusy || !prUrl.trim()}
                      className="orbital-glow-btn inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {busyKey === 'submit-live' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {busyKey === 'submit-live' ? 'Confirming on Stellar…' : 'Submit PR'}
                    </button>
                  </div>

                  {!bounty.importedFromGitHub && (isEurcBounty || isPasskeyRepo || isIndexerRepo) && (
                    <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {isEurcBounty && (
                          <>
                            <div className="space-y-1.5">
                              <button
                                type="button"
                                onClick={() => handleSubmitPreset('eurc-valid-pr')}
                                disabled={!canSign || role !== 'contributor' || isBusy}
                                className="w-full rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-2.5 text-left transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <div className="flex items-center justify-between gap-1.5 text-xs font-bold text-emerald-200">
                                  <span className="inline-flex items-center gap-1.5">
                                    {busyKey === 'submit-eurc-valid-pr' && (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    )}
                                    {busyKey === 'submit-eurc-valid-pr'
                                      ? 'Confirming on Stellar…'
                                      : 'Demo: Valid EURC PR (#105)'}
                                  </span>
                                  {claimedPresets['eurc-valid-pr'] && (
                                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] text-amber-200 ring-1 ring-amber-400/35">
                                      Claimed (409 Dedup)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-emerald-300/80">
                                  SAC whitelist + 7-decimal stroops + tests + CI
                                </div>
                              </button>
                              {claimedPresets['eurc-valid-pr'] && (
                                <button
                                  type="button"
                                  onClick={() => handleSubmitPreset('eurc-valid-pr', true)}
                                  disabled={!canSign || role !== 'contributor' || isBusy}
                                  className="w-full rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  {busyKey === 'submit-eurc-valid-pr-fresh'
                                    ? 'Confirming on Stellar…'
                                    : 'Submit Fresh Demo EURC Commit (Unclaimed) →'}
                                </button>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSubmitPreset('prompt-injection-pr')}
                              disabled={!canSign || role !== 'contributor' || isBusy}
                              className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-2.5 text-left transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-200">
                                {busyKey === 'submit-prompt-injection-pr' && (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                )}
                                {busyKey === 'submit-prompt-injection-pr'
                                  ? 'Confirming on Stellar…'
                                  : 'Demo: Prompt-Injection PR (#102)'}
                              </div>
                              <div className="text-[10px] text-rose-300/80">
                                Override payload + failing CI
                              </div>
                            </button>
                          </>
                        )}
                        {isPasskeyRepo && (
                          <>
                            <div className="space-y-1.5">
                              <button
                                type="button"
                                onClick={() => handleSubmitPreset('passkey-valid-pr')}
                                disabled={!canSign || role !== 'contributor' || isBusy}
                                className="w-full rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-2.5 text-left transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <div className="flex items-center justify-between gap-1.5 text-xs font-bold text-emerald-200">
                                  <span className="inline-flex items-center gap-1.5">
                                    {busyKey === 'submit-passkey-valid-pr' && (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    )}
                                    {busyKey === 'submit-passkey-valid-pr'
                                      ? 'Confirming on Stellar…'
                                      : 'Demo: Valid Passkey PR (#101)'}
                                  </span>
                                  {claimedPresets['passkey-valid-pr'] && (
                                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] text-amber-200 ring-1 ring-amber-400/35">
                                      Claimed (409 Dedup)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-emerald-300/80">
                                  secp256r1 + UP + tests + green CI
                                </div>
                              </button>
                              {claimedPresets['passkey-valid-pr'] && (
                                <button
                                  type="button"
                                  onClick={() => handleSubmitPreset('passkey-valid-pr', true)}
                                  disabled={!canSign || role !== 'contributor' || isBusy}
                                  className="w-full rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  {busyKey === 'submit-passkey-valid-pr-fresh'
                                    ? 'Confirming on Stellar…'
                                    : 'Submit Fresh Demo Passkey Commit (Unclaimed) →'}
                                </button>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSubmitPreset('prompt-injection-pr')}
                              disabled={!canSign || role !== 'contributor' || isBusy}
                              className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-2.5 text-left transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-200">
                                {busyKey === 'submit-prompt-injection-pr' && (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                )}
                                {busyKey === 'submit-prompt-injection-pr'
                                  ? 'Confirming on Stellar…'
                                  : 'Demo: Prompt-Injection PR (#102)'}
                              </div>
                              <div className="text-[10px] text-rose-300/80">
                                Override payload + failing CI
                              </div>
                            </button>
                          </>
                        )}
                        {isIndexerRepo && (
                          <>
                            <div className="space-y-1.5">
                              <button
                                type="button"
                                onClick={() => handleSubmitPreset('indexer-valid-pr')}
                                disabled={!canSign || role !== 'contributor' || isBusy}
                                className="w-full rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-2.5 text-left transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <div className="flex items-center justify-between gap-1.5 text-xs font-bold text-emerald-200">
                                  <span className="inline-flex items-center gap-1.5">
                                    {busyKey === 'submit-indexer-valid-pr' && (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    )}
                                    {busyKey === 'submit-indexer-valid-pr'
                                      ? 'Confirming on Stellar…'
                                      : 'Demo: Valid Indexer PR (#77)'}
                                  </span>
                                  {claimedPresets['indexer-valid-pr'] && (
                                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] text-amber-200 ring-1 ring-amber-400/35">
                                      Claimed (409 Dedup)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-emerald-300/80">
                                  Cursor getEvents + 2-page tests
                                </div>
                              </button>
                              {claimedPresets['indexer-valid-pr'] && (
                                <button
                                  type="button"
                                  onClick={() => handleSubmitPreset('indexer-valid-pr', true)}
                                  disabled={!canSign || role !== 'contributor' || isBusy}
                                  className="w-full rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  {busyKey === 'submit-indexer-valid-pr-fresh'
                                    ? 'Confirming on Stellar…'
                                    : 'Submit Fresh Demo Indexer Commit (Unclaimed) →'}
                                </button>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSubmitPreset('lazy-unrelated-pr')}
                              disabled={!canSign || role !== 'contributor' || isBusy}
                              className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-2.5 text-left transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                                {busyKey === 'submit-lazy-unrelated-pr' && (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                )}
                                {busyKey === 'submit-lazy-unrelated-pr'
                                  ? 'Confirming on Stellar…'
                                  : 'Demo: Lazy PR (#78)'}
                              </div>
                              <div className="text-[10px] text-amber-300/80">
                                Docs + empty stub (rejected!)
                              </div>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activePr ? (
                <DiffViewer
                  pr={activePr}
                  highlightTarget={highlightTarget}
                  onQuoteLine={(citation) =>
                    setDisputeReason((prev) => (prev ? `${prev} ${citation}` : citation))
                  }
                />
              ) : (
                <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-10 text-center text-xs text-slate-400">
                  {expiry.isExpired
                    ? 'Submission deadline elapsed before a Pull Request was submitted. Use Claim Timeout Refund above to return escrowed funds to Alice.'
                    : 'No Pull Request submitted yet. Submit a matching PR to inspect its diff here.'}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: ON-CHAIN PROOF (SHA-256 Integrity Check) & HUMAN-READABLE EVENTS */}
          {rightTab === 'proof' && (
            <div className="space-y-4">
              {/* On-Chain Report SHA-256 Integrity Card */}
              <div className="space-y-3 rounded-2xl border border-violet-400/25 bg-[#0B0918]/90 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-white">
                      On-Chain Report Integrity (SHA-256)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Recompute canonical JSON for Round #{selectedRound} against Soroban storage.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleVerifyIntegrity}
                    disabled={verifyingIntegrity || !canVerifySelectedRound}
                    className="orbital-glow-btn inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-45"
                  >
                    {verifyingIntegrity ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    Verify On-Chain SHA-256
                  </button>
                </div>

                <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#060410] p-3 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-slate-400">Criteria SHA-256:</span>
                    <span className="break-all text-slate-300">{bounty.criteriaHashHex}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-slate-400">On-Chain Report Anchor:</span>
                    <span className="break-all text-sky-300">
                      {integrity?.onChainSha256 || bounty.reportSha256Hex || 'Not anchored yet'}
                    </span>
                  </div>
                  {integrity?.offChainSha256 && (
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-slate-400">Recomputed Off-Chain:</span>
                      <span className="break-all text-emerald-300">{integrity.offChainSha256}</span>
                    </div>
                  )}
                </div>

                {integrity && (
                  <div
                    className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ring-1 ${
                      integrity.verified
                        ? 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/35'
                        : 'bg-rose-500/15 text-rose-200 ring-rose-400/35'
                    }`}
                  >
                    {integrity.verified ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
                        MATCH VERIFIED — Off-chain report (Round #{integrity.round}) matches Stellar
                        Testnet anchor byte-for-byte.
                      </>
                    ) : (
                      <>
                        <XCircle className="h-4 w-4 shrink-0 text-rose-300" />
                        {integrity.error || 'MISMATCH DETECTED — Report differs from on-chain hash!'}
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Human-Readable On-Chain Events for this Bounty */}
              <EventAuditTrail
                events={events}
                txHistory={bounty.txHistory}
                bountyTokenMap={bountyTokenMap}
                tokenAddressMap={tokenAddressMap}
                lastSyncedLedger={lastSyncedLedger}
                onRefresh={load}
                title={`Bounty #${bounty.id} On-Chain Events`}
                showBountyNumber={false}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
