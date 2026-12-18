import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { BountyBoard } from './components/BountyBoard';
import { BountyDetail } from './components/BountyDetail';
import { CreateBountyModal, type DemoTemplateId } from './components/CreateBountyModal';
import { Header } from './components/Header';
import { LedgerView } from './components/LedgerView';
import { OnChainProofDrawer } from './components/OnChainProofDrawer';
import { TxProgressToast } from './components/TxProgressToast';
import {
  createInMemoryDemoP256Passkey,
  registerRealWebAuthnPasskey,
  type ActiveBrowserPasskey,
} from './passkey';
import {
  formatFriendlyTxError,
  type StartTxOptions,
  type SucceedTxOptions,
  type TxTrackerController,
  type TxTrackerState,
} from './txTracker';
import type { BountyItem, HealthData, RoleId } from './types';

function readUrlRoute(): { view: 'bounties' | 'ledger'; bountyId: number | null } {
  const params = new URLSearchParams(window.location.search);
  const b = params.get('bounty');
  if (b && /^\d+$/.test(b)) {
    return { view: 'bounties', bountyId: Number(b) };
  }
  if (params.get('view') === 'ledger') {
    return { view: 'ledger', bountyId: null };
  }
  return { view: 'bounties', bountyId: null };
}

export default function App() {
  const initialRoute = readUrlRoute();
  const [activeView, setActiveView] = useState<'bounties' | 'ledger'>(initialRoute.view);
  const [selectedBountyId, setSelectedBountyId] = useState<number | null>(initialRoute.bountyId);

  const [health, setHealth] = useState<HealthData | null>(null);
  const [bounties, setBounties] = useState<BountyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<RoleId>('maintainer');
  const [createOpen, setCreateOpen] = useState(false);
  const [createInitialTemplate, setCreateInitialTemplate] = useState<DemoTemplateId | null>(null);
  const [proofDrawerOpen, setProofDrawerOpen] = useState(false);
  const [passkey, setPasskey] = useState<ActiveBrowserPasskey | null>(null);
  const [partialError, setPartialError] = useState<string | null>(null);

  // Global floating on-chain transaction progress tracker
  const [txState, setTxState] = useState<TxTrackerState | null>(null);
  const txIdRef = useRef(0);
  const txStepTimerRef = useRef<number | null>(null);

  const clearTxStepTimer = useCallback(() => {
    if (txStepTimerRef.current !== null) {
      window.clearTimeout(txStepTimerRef.current);
      txStepTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTxStepTimer, [clearTxStepTimer]);

  const txTracker = useMemo<TxTrackerController>(
    () => ({
      start: (opts: StartTxOptions) => {
        clearTxStepTimer();
        const id = ++txIdRef.current;
        setTxState({
          id,
          title: opts.title,
          signerLabel: opts.signerLabel,
          confirmingLabel: opts.confirmingLabel || 'Confirming on Stellar Testnet (~5s)…',
          confirmingSubtext:
            opts.confirmingSubtext ||
            'Waiting for Stellar ledger finality (usually 5–7s). Feel free to keep reading while this finishes.',
          phase: 'signing',
          startedAtMs: Date.now(),
        });
        if (!opts.manualConfirmingStep) {
          txStepTimerRef.current = window.setTimeout(() => {
            setTxState((prev) =>
              prev && prev.id === id && prev.phase === 'signing'
                ? { ...prev, phase: 'confirming' }
                : prev
            );
          }, 650);
        }
        return id;
      },
      markConfirming: (id: number, confirmingLabel?: string) => {
        clearTxStepTimer();
        setTxState((prev) =>
          prev && prev.id === id && prev.phase === 'signing'
            ? {
                ...prev,
                phase: 'confirming',
                confirmingLabel: confirmingLabel || prev.confirmingLabel,
              }
            : prev
        );
      },
      succeed: (id: number, opts?: SucceedTxOptions) => {
        clearTxStepTimer();
        setTxState((prev) =>
          prev && prev.id === id
            ? {
                ...prev,
                phase: opts?.heldForReview ? 'held' : 'confirmed',
                finishedAtMs: Date.now(),
                ledger: opts?.ledger,
                txHash: opts?.txHash,
                explorerUrl: opts?.explorerUrl,
                confirmedHeadline: opts?.confirmedHeadline,
                nextStepHint: opts?.nextStepHint,
                nextStepAction: opts?.nextStepAction,
              }
            : prev
        );
      },
      fail: (id: number, err: unknown) => {
        clearTxStepTimer();
        setTxState((prev) =>
          prev && prev.id === id
            ? {
                ...prev,
                phase: 'error',
                finishedAtMs: Date.now(),
                errorInfo: formatFriendlyTxError(err),
              }
            : prev
        );
      },
      dismiss: () => {
        clearTxStepTimer();
        setTxState(null);
      },
    }),
    [clearTxStepTimer]
  );

  const navigate = useCallback((view: 'bounties' | 'ledger', bountyId: number | null) => {
    setActiveView(view);
    setSelectedBountyId(bountyId);
    const url = new URL(window.location.href);
    url.searchParams.delete('bounty');
    url.searchParams.delete('view');
    if (bountyId !== null) {
      url.searchParams.set('bounty', String(bountyId));
    } else if (view === 'ledger') {
      url.searchParams.set('view', 'ledger');
    }
    window.history.pushState({}, '', url.toString());
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readUrlRoute();
      setActiveView(next.view);
      setSelectedBountyId(next.bountyId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshAll = useCallback(async () => {
    const errors: string[] = [];
    const [hRes, bRes] = await Promise.allSettled([api.getHealth(), api.listBounties()]);

    if (hRes.status === 'fulfilled') setHealth(hRes.value);
    else errors.push(`health: ${hRes.reason?.message || 'failed'}`);

    if (bRes.status === 'fulfilled') setBounties(bRes.value.bounties);
    else errors.push(`bounties: ${bRes.reason?.message || 'failed'}`);

    setPartialError(errors.length > 0 ? errors.join(' · ') : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleOpenCreate = useCallback(() => {
    setCreateInitialTemplate(null);
    setCreateOpen(true);
  }, []);

  const existingTitles = useMemo(() => bounties.map((b) => b.title), [bounties]);
  const canSign = Boolean(health?.canSign);

  const handleStartGuidedDemo = useCallback(() => {
    if (!canSign) return;
    setRole('maintainer');
    const lowerTitles = new Set(bounties.map((b) => b.title.trim().toLowerCase()));
    const preferred: DemoTemplateId = !lowerTitles.has(
      'add multi-token eurc escrow whitelist & decimal guards'
    )
      ? 'eurc'
      : !lowerTitles.has('add cursor-paginated soroban rpc event indexer & stellarexpert links')
        ? 'indexer'
        : 'passkey';
    setCreateInitialTemplate(preferred);
    setCreateOpen(true);
  }, [bounties]);

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04030A] text-[#F4F4F9]">
      {/* Orbital Horizon Eclipse Backdrop & Starfield */}
      <div className="orbital-planet-arc" aria-hidden="true" />
      <div className="orbital-stars" aria-hidden="true" />

      <div className="relative z-10">
        <Header
          health={health}
          activeView={activeView}
          onViewChange={(view) => navigate(view, null)}
          role={role}
          onRoleChange={setRole}
          passkey={passkey}
          onOpenProofDrawer={() => setProofDrawerOpen(true)}
          onOpenCreate={handleOpenCreate}
        />

        <main
          className={`mx-auto max-w-7xl space-y-5 px-4 py-5 ${txState ? 'pb-28' : 'pb-16'}`}
        >
          {health && !health.canSign && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-100 backdrop-blur-md">
              <span>
                <strong className="text-white">Read-Only Testnet Inspection Mode:</strong> Inspect
                all live bounties, code diffs, AI audit reports, and verify on-chain SHA-256 hashes
                immediately. To enable write actions with fresh Friendbot Testnet accounts (Node.js
                only, no Rust/CLI required), run{' '}
                <code className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                  npm run deploy:testnet
                </code>{' '}
                and restart{' '}
                <code className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                  npm run dev
                </code>
                .
              </span>
            </div>
          )}

          {partialError && (
            <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 backdrop-blur-md">
              Partial RPC Notice: {partialError}
            </div>
          )}

          {activeView === 'ledger' ? (
            <LedgerView
              health={health}
              role={role}
              onOpenBounty={(id) => navigate('bounties', id)}
            />
          ) : selectedBountyId !== null ? (
            <BountyDetail
              bountyId={selectedBountyId}
              health={health}
              role={role}
              onRoleChange={setRole}
              canSign={canSign}
              chainTimeSecs={health?.chainTimeSecs || Math.floor(Date.now() / 1000)}
              passkey={passkey}
              txTracker={txTracker}
              onBack={() => {
                navigate('bounties', null);
                refreshAll();
              }}
              onRefreshGlobal={refreshAll}
            />
          ) : (
            <BountyBoard
              bounties={bounties}
              health={health}
              loading={loading}
              canSign={canSign}
              chainTimeSecs={health?.chainTimeSecs || Math.floor(Date.now() / 1000)}
              onSelect={(id) => navigate('bounties', id)}
              onOpenCreate={handleOpenCreate}
              onStartGuidedDemo={handleStartGuidedDemo}
            />
          )}
        </main>
      </div>

      <CreateBountyModal
        open={createOpen}
        role={role}
        canSign={canSign}
        initialTemplateId={createInitialTemplate}
        existingTitles={existingTitles}
        onClose={() => {
          setCreateOpen(false);
          setCreateInitialTemplate(null);
        }}
        onRoleChange={setRole}
        passkey={passkey}
        txTracker={txTracker}
        onCreated={(created) => {
          setCreateOpen(false);
          setCreateInitialTemplate(null);
          refreshAll();
          navigate('bounties', created.id);
        }}
      />

      <OnChainProofDrawer
        open={proofDrawerOpen}
        onClose={() => setProofDrawerOpen(false)}
        health={health}
        passkey={passkey}
        onRegisterWebAuthn={async () => {
          const pk = await registerRealWebAuthnPasskey();
          setPasskey(pk);
        }}
        onCreateDemoP256={async () => {
          const pk = await createInMemoryDemoP256Passkey();
          setPasskey(pk);
        }}
        onClearPasskey={() => setPasskey(null)}
      />

      <TxProgressToast state={txState} onDismiss={txTracker.dismiss} />
    </div>
  );
}
