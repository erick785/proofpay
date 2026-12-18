import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Fingerprint,
  HelpCircle,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ActiveBrowserPasskey } from '../passkey';
import type { TxTrackerController } from '../txTracker';
import type { BountyItem, RoleId } from '../types';

export type DemoTemplateId = 'eurc' | 'passkey' | 'indexer';

interface CreateBountyModalProps {
  open: boolean;
  role: RoleId;
  canSign?: boolean;
  initialTemplateId?: DemoTemplateId | null;
  existingTitles?: string[];
  onClose: () => void;
  onRoleChange: (role: RoleId) => void;
  passkey: ActiveBrowserPasskey | null;
  txTracker: TxTrackerController;
  onCreated: (bounty: BountyItem) => void;
}

const DEMO_TEMPLATES = [
  {
    id: 'eurc' as const,
    label: 'EURC Whitelist (40 XLM)',
    title: 'Add multi-token EURC escrow whitelist & decimal guards',
    repoRef: 'proofpay-demo/soroban-escrow-sdk#58',
    issueUrl: 'https://github.com/proofpay-demo/soroban-escrow-sdk/issues/58',
    description:
      'Support whitelisted EURC SAC escrow deposits with strict 7-decimal stroop validation, conservation tests, and CI checks.',
    tokenSymbol: 'XLM' as const,
    amount: '40',
    challengeWindowSecs: 180,
    criteria: [
      'Validate whitelisted SAC token addresses and enforce 7-decimal stroop bounds',
      'Add unit tests covering multi-asset EURC/XLM conservation invariants',
      'All CI checks and WASM release build pass cleanly',
      'Document supported SAC asset onboarding in README',
    ],
  },
  {
    id: 'passkey' as const,
    label: 'Passkey SDK (50 XLM)',
    title: 'Harden Soroban WebAuthn Passkey verification & unit tests',
    repoRef: 'proofpay-demo/soroban-escrow-sdk#42',
    issueUrl: 'https://github.com/proofpay-demo/soroban-escrow-sdk/issues/42',
    description:
      'Implement replay-safe WebAuthn P-256 verification on Soroban Protocol 30 with unit test coverage and clean CI.',
    tokenSymbol: 'XLM' as const,
    amount: '50',
    challengeWindowSecs: 180,
    criteria: [
      'Implement secp256r1 challenge verification with User Presence check',
      'Add comprehensive Rust unit tests including forged key trap',
      'All CI checks and WASM release build pass cleanly',
      'Document security invariants in README or rustdoc',
    ],
  },
  {
    id: 'indexer' as const,
    label: 'Soroban Indexer (25 USDC)',
    title: 'Add cursor-paginated Soroban RPC event indexer & StellarExpert links',
    repoRef: 'proofpay-demo/soroban-indexer#19',
    issueUrl: 'https://github.com/proofpay-demo/soroban-indexer/issues/19',
    description:
      'Implement cursor-paginated Soroban RPC getEvents decoding, StellarExpert Testnet TX links, and multi-page unit tests.',
    tokenSymbol: 'USDC' as const,
    amount: '25',
    challengeWindowSecs: 15,
    criteria: [
      'Implement Soroban RPC getEvents cursor pagination and topic/value decoding',
      'Add StellarExpert Testnet explorer transaction links',
      'Include multi-page unit tests verifying event ID and amount assertions',
      'All CI build and lint checks pass',
    ],
  },
];

function formatChallengeLabel(secs: number): string {
  if (secs < 60) return `${secs}s challenge`;
  if (secs < 3600) return `${Math.round(secs / 60)}m challenge`;
  return `${Math.round(secs / 3600)}h challenge`;
}

export const CreateBountyModal: React.FC<CreateBountyModalProps> = ({
  open,
  role,
  canSign = true,
  initialTemplateId = null,
  existingTitles = [],
  onClose,
  onRoleChange,
  passkey,
  txTracker,
  onCreated,
}) => {
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importedRepoId, setImportedRepoId] = useState<number | undefined>(undefined);
  const [importedFromGitHub, setImportedFromGitHub] = useState(false);

  const [title, setTitle] = useState('');
  const [repoRef, setRepoRef] = useState('');
  const [issueUrl, setIssueUrl] = useState('');
  const [description, setDescription] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState<'XLM' | 'USDC'>('XLM');
  const [amount, setAmount] = useState('50');
  const [challengeWindowSecs, setChallengeWindowSecs] = useState<number>(180);
  const [timingPreset, setTimingPreset] = useState<'demo' | 'production'>('demo');
  const [criteria, setCriteria] = useState<string[]>(['']);
  const [bindPasskey, setBindPasskey] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmedCriteria, setConfirmedCriteria] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyTemplate = (tpl: (typeof DEMO_TEMPLATES)[number]) => {
    setError(null);
    setImportNotice(null);
    setImportedRepoId(undefined);
    setImportedFromGitHub(false);
    const normalizedExisting = new Set(existingTitles.map((t) => t.trim().toLowerCase()));
    let nextTitle = tpl.title;
    if (normalizedExisting.has(nextTitle.trim().toLowerCase())) {
      let suffix = 2;
      while (normalizedExisting.has(`${tpl.title} (Run #${suffix})`.toLowerCase())) {
        suffix += 1;
      }
      nextTitle = `${tpl.title} (Run #${suffix})`;
    }
    setTitle(nextTitle);
    setRepoRef(tpl.repoRef);
    setIssueUrl(tpl.issueUrl);
    setDescription(tpl.description);
    setTokenSymbol(tpl.tokenSymbol);
    setAmount(tpl.amount);
    setChallengeWindowSecs(tpl.challengeWindowSecs);
    setCriteria([...tpl.criteria]);
    setConfirmedCriteria(false);
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setImportNotice(null);
    setShowAdvanced(false);
    if (initialTemplateId) {
      const tpl = DEMO_TEMPLATES.find((t) => t.id === initialTemplateId);
      if (tpl) {
        applyTemplate(tpl);
        return;
      }
    }
    setImportUrl('');
    setImportedRepoId(undefined);
    setImportedFromGitHub(false);
    setTitle('');
    setRepoRef('');
    setIssueUrl('');
    setDescription('');
    setTokenSymbol('XLM');
    setAmount('50');
    setChallengeWindowSecs(180);
    setTimingPreset('demo');
    setCriteria(['']);
    setBindPasskey(true);
    setConfirmedCriteria(false);
  }, [open, initialTemplateId]);

  if (!open) return null;

  const handleImportIssue = async () => {
    setError(null);
    setImportNotice(null);
    if (!importUrl.trim()) {
      setError('Paste a public GitHub Issue URL (https://github.com/owner/repo/issues/N).');
      return;
    }
    setImporting(true);
    try {
      const { issue } = await api.importGitHubIssue(importUrl.trim());
      setTitle(issue.title);
      setRepoRef(issue.repoRef);
      setIssueUrl(issue.issueUrl);
      setDescription(issue.body.slice(0, 500));
      setCriteria(issue.suggestedCriteria);
      setImportedRepoId(issue.repoId);
      setImportedFromGitHub(true);
      setConfirmedCriteria(false);
      setImportNotice(
        issue.extractedFromChecklist
          ? `Imported ${issue.repoRef} (repo ID ${issue.repoId}) and extracted ${issue.suggestedCriteria.length} checklist criteria. Review and confirm before locking funds.`
          : `Imported ${issue.repoRef} (repo ID ${issue.repoId}). Issue had no markdown checklist; generated ${issue.suggestedCriteria.length} editable criteria.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!canSign) {
      setError('Read-only mode: run `npm run deploy:testnet` and restart `npm run dev` to fund bounties.');
      return;
    }
    if (role !== 'maintainer') {
      setError('Only Maintainer · Alice can create and fund new bounties. Switch role first.');
      return;
    }
    if (!repoRef.trim()) {
      setShowAdvanced(true);
      setError(
        'Target Repo / Issue Ref (owner/repo#N) is required. Import a GitHub Issue, choose a demo template, or fill it under Advanced Escrow & Passkey Settings.'
      );
      return;
    }
    const cleanedCriteria = criteria.map((c) => c.trim()).filter(Boolean);
    if (cleanedCriteria.length === 0) {
      setError('Add at least one verifiable acceptance criterion.');
      return;
    }
    if (!confirmedCriteria) {
      setError('Confirm the acceptance criteria & timeout policy before locking escrowed funds.');
      return;
    }

    setSubmitting(true);
    const txId = txTracker.start({
      title: `Create & Lock Bounty (${amount} ${tokenSymbol})`,
      signerLabel: 'Sponsored Testnet Fee-Bump (Demo Alice)',
      confirmingLabel: 'Confirming on Stellar Testnet (~5s)…',
    });
    try {
      const res = await api.createBounty(role, {
        title,
        description,
        repoRef: repoRef.trim(),
        repoId: importedRepoId,
        issueUrl,
        importedFromGitHub,
        tokenSymbol,
        amount,
        criteria: cleanedCriteria,
        submissionWindowSecs: timingPreset === 'demo' ? 7 * 86400 : 14 * 86400,
        reviewWindowSecs: timingPreset === 'demo' ? 1800 : 86400,
        challengeWindowSecs,
        disputeWindowSecs: timingPreset === 'demo' ? 3600 : 7 * 86400,
        bindPasskey,
        passkeyPubKeyHex: bindPasskey && passkey ? passkey.publicKeyHex : undefined,
        passkeySource: bindPasskey && passkey ? passkey.mode : undefined,
      });
      txTracker.succeed(txId, {
        ledger: res.tx.ledger,
        txHash: res.tx.txHash,
        explorerUrl: res.tx.explorerUrl,
        nextStepHint: `Next: Switch to Bob · Contributor to submit a PR for Bounty #${res.bounty.id}.`,
        nextStepAction: {
          label: 'Switch to Bob · Contributor',
          onClick: () => onRoleChange('contributor'),
        },
      });
      onCreated(res.bounty);
    } catch (err) {
      txTracker.fail(txId, err);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    onClose();
  };

  const advancedSummaryParts = [
    formatChallengeLabel(challengeWindowSecs),
    bindPasskey ? 'Passkey bound' : 'Passkey off',
    timingPreset === 'demo' ? 'Demo exit bounds' : 'Prod exit bounds',
    repoRef.trim() ? repoRef.trim() : null,
  ].filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/70 backdrop-blur-md">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-violet-400/25 bg-[#0D0B1C]/95 text-slate-100 shadow-2xl backdrop-blur-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-white">New Escrowed Bounty</h2>
            <p className="text-xs text-slate-400">
              Lock funds in escrow until a PR passes your checklist.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label="Close drawer"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <form id="create-bounty-form" onSubmit={handleSubmit} className="space-y-4">
            {/* 1. Import Public GitHub Issue or Demo Template */}
            <div className="space-y-2.5 rounded-2xl border border-violet-400/25 bg-violet-500/[0.08] p-3.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-violet-100">
                  <Download className="h-3.5 w-3.5 text-violet-300" />
                  Import Public GitHub Issue
                </span>
                <span className="font-mono text-[10px] text-sky-300/90">
                  Open public issues only
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo/issues/42"
                  className="flex-1 rounded-xl border border-white/15 bg-[#070513] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleImportIssue}
                  disabled={importing}
                  className="orbital-glow-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-45"
                >
                  {importing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Import
                </button>
              </div>
              {importNotice && (
                <p className="rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] text-emerald-200">
                  {importNotice}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                  <Sparkles className="h-3 w-3 text-amber-300" />
                  Demo presets:
                </span>
                {DEMO_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-violet-400/50 hover:bg-violet-500/15 hover:text-white"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            {/* 2. Title & Description */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-200">Bounty Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Describe the concrete deliverable..."
                  className="mt-1 w-full rounded-xl border border-white/15 bg-[#070513] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-200">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Scope, edge cases, and verification expectations..."
                  className="mt-1 w-full rounded-xl border border-white/15 bg-[#070513] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none"
                />
              </div>
            </div>

            {/* 3. Reward Amount & Token */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="flex h-4 items-center text-xs font-semibold text-slate-200">
                  Reward Amount
                </label>
                <input
                  type="text"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="mt-1 h-[38px] w-full rounded-xl border border-white/15 bg-[#070513] px-3 py-2 font-mono text-sm font-semibold text-white focus:border-violet-400/60 focus:outline-none"
                />
              </div>
              <div>
                <label className="flex h-4 items-center gap-1 text-xs font-semibold text-slate-200">
                  Reward Token
                  <span
                    title="Tokens are locked in a Stellar Asset Contract (SAC) escrow. USDC uses a self-issued Testnet demo token."
                    className="cursor-help text-slate-400 hover:text-slate-200"
                  >
                    <HelpCircle className="h-3 w-3" />
                  </span>
                </label>
                <select
                  value={tokenSymbol}
                  onChange={(e) => setTokenSymbol(e.target.value as 'XLM' | 'USDC')}
                  className="mt-1 h-[38px] w-full rounded-xl border border-white/15 bg-[#070513] px-3 py-2 text-sm font-semibold text-white focus:border-violet-400/60 focus:outline-none"
                >
                  <option value="XLM" className="bg-[#0F0D1E] text-slate-100">
                    XLM (Stellar Testnet)
                  </option>
                  <option value="USDC" className="bg-[#0F0D1E] text-slate-100">
                    USDC (Testnet Demo)
                  </option>
                </select>
              </div>
            </div>

            {/* 4. Acceptance Criteria Checklist */}
            <div>
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-200">
                  Acceptance Checklist
                  <span
                    title="Hashed with SHA-256 and locked on Stellar so rules cannot change after funding."
                    className="cursor-help text-slate-400 hover:text-slate-200"
                  >
                    <HelpCircle className="h-3 w-3" />
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => setCriteria((prev) => [...prev, ''])}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 hover:text-sky-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
              <div className="mt-2 space-y-1.5">
                {criteria.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-5 text-center font-mono text-[11px] font-semibold text-slate-400">
                      c{idx + 1}
                    </span>
                    <input
                      type="text"
                      value={c}
                      onChange={(e) =>
                        setCriteria((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                      }
                      placeholder="Describe a verifiable requirement..."
                      className="flex-1 rounded-xl border border-white/15 bg-[#070513] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none"
                    />
                    {criteria.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCriteria((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Remove criterion c${idx + 1}`}
                        className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Collapsed-by-default Advanced Escrow & Passkey Settings */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03]">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="flex w-full items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left transition hover:bg-white/[0.04]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-violet-300" />
                    Advanced Escrow &amp; Passkey Settings
                  </div>
                  {!showAdvanced && (
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {advancedSummaryParts.join(' · ')}
                    </div>
                  )}
                </div>
                {showAdvanced ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                )}
              </button>

              {showAdvanced && (
                <div className="space-y-3 border-t border-white/10 px-3.5 py-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-200">
                        Target Repo / Issue Ref
                      </label>
                      <input
                        type="text"
                        value={repoRef}
                        onChange={(e) => {
                          setRepoRef(e.target.value);
                          setImportedRepoId(undefined);
                          setImportedFromGitHub(false);
                        }}
                        placeholder="owner/repo#42"
                        className="mt-1 w-full rounded-xl border border-white/15 bg-[#070513] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-200">
                        Issue URL
                      </label>
                      <input
                        type="url"
                        value={issueUrl}
                        onChange={(e) => setIssueUrl(e.target.value)}
                        placeholder="https://github.com/owner/repo/issues/42"
                        className="mt-1 w-full rounded-xl border border-white/15 bg-[#070513] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400/60 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-200">
                        Challenge Window (D)
                      </label>
                      <select
                        value={challengeWindowSecs}
                        onChange={(e) => setChallengeWindowSecs(Number(e.target.value))}
                        className="mt-1 w-full rounded-xl border border-white/15 bg-[#070513] px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-400/60 focus:outline-none"
                      >
                        <option value={15} className="bg-[#0F0D1E] text-slate-100">
                          15s (Fast Payout Demo)
                        </option>
                        <option value={180} className="bg-[#0F0D1E] text-slate-100">
                          3m (Dispute Demo)
                        </option>
                        <option value={172800} className="bg-[#0F0D1E] text-slate-100">
                          48h (Production)
                        </option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-200">
                        Exit Bounds (T/V/R)
                      </label>
                      <select
                        value={timingPreset}
                        onChange={(e) =>
                          setTimingPreset(e.target.value as 'demo' | 'production')
                        }
                        className="mt-1 w-full rounded-xl border border-white/15 bg-[#070513] px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-400/60 focus:outline-none"
                      >
                        <option value="demo" className="bg-[#0F0D1E] text-slate-100">
                          Demo (7d / 30m / 1h)
                        </option>
                        <option value="production" className="bg-[#0F0D1E] text-slate-100">
                          Prod (14d / 24h / 7d)
                        </option>
                      </select>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-[#070513] p-2.5">
                    <input
                      type="checkbox"
                      checked={bindPasskey}
                      onChange={(e) => setBindPasskey(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-white/25 bg-[#0D0B1C] accent-violet-500"
                    />
                    <div className="text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                        <Fingerprint className="h-3.5 w-3.5 text-emerald-400" />
                        Bind P-256 Passkey for Gasless secp256r1 Disputes
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {passkey
                          ? `Active key: ${passkey.label} (${passkey.mode}).`
                          : "Defaults to Alice's local demo P-256 key (or configure WebAuthn / Demo RAM P-256 in On-Chain Proof)."}
                      </p>
                    </div>
                  </label>
                </div>
              )}
            </div>

            {/* Explicit Maintainer Confirmation */}
            <label
              className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5"
              title="Enforced on-chain via permissionless T/V/R timeout refunds and challenge window D."
            >
              <input
                type="checkbox"
                checked={confirmedCriteria}
                onChange={(e) => setConfirmedCriteria(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-amber-400/50 bg-[#070513] accent-violet-500"
              />
              <span className="text-xs leading-snug text-amber-100">
                I confirm this checklist (refundable if unfilled; auto-pays if unchallenged).
              </span>
            </label>
          </form>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/10 bg-[#090715] px-6 py-3.5">
          <div className="min-w-0 text-[11px] text-slate-400">
            {!canSign ? (
              <span className="font-medium text-sky-300">
                Read-only mode · run npm run deploy:testnet to unlock writes
              </span>
            ) : !confirmedCriteria && !submitting ? (
              <span>Check the box above to enable escrow funding</span>
            ) : submitting ? (
              <span className="font-medium text-violet-300">
                Sponsored Testnet fee-bump · ~5s finality
              </span>
            ) : (
              <span className="font-medium text-emerald-300">
                Ready · Sponsored fee-bump (no gas)
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="rounded-full border border-white/15 bg-white/[0.05] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-45"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-bounty-form"
              disabled={!canSign || role !== 'maintainer' || submitting || !confirmedCriteria}
              className="orbital-glow-btn inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {submitting
                ? 'Confirming on Stellar…'
                : `Lock ${amount || '0'} ${tokenSymbol} in Escrow`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
