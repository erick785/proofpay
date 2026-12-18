import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Fingerprint,
  Info,
  KeyRound,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { HealthData } from '../types';
import type { ActiveBrowserPasskey } from '../passkey';

interface OnChainProofDrawerProps {
  open: boolean;
  onClose: () => void;
  health: HealthData | null;
  passkey: ActiveBrowserPasskey | null;
  onRegisterWebAuthn: () => Promise<void>;
  onCreateDemoP256: () => Promise<void>;
  onClearPasskey: () => void;
}

export const OnChainProofDrawer: React.FC<OnChainProofDrawerProps> = ({
  open,
  onClose,
  health,
  passkey,
  onRegisterWebAuthn,
  onCreateDemoP256,
  onClearPasskey,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [pkError, setPkError] = useState<string | null>(null);

  if (!open) return null;

  const runPk = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setPkError(null);
    try {
      await fn();
    } catch (err) {
      setPkError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-md">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-violet-400/25 bg-[#0D0B1C]/95 text-slate-100 shadow-2xl backdrop-blur-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/20 text-violet-300 ring-1 ring-violet-400/35">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Verify On-Chain Proof &amp; Identity</h2>
              <p className="text-xs text-slate-400">
                Live Stellar Testnet Protocol 30 deployment, Registry &amp; Passkey state
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close proof drawer"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Contract & Registry */}
          <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">Soroban Escrow Contract</span>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-400/35">
                {health?.latestLedger ? `Ledger #${health.latestLedger.toLocaleString()}` : 'Testnet'}
              </span>
            </div>

            {health?.contractId && (
              <div>
                <div className="text-[11px] text-slate-400">Contract ID</div>
                <a
                  href={health.contractExplorerUrl || '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1 break-all font-mono text-[11px] font-semibold text-sky-300 hover:text-sky-200 hover:underline"
                >
                  {health.contractId}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
            )}

            {health?.wasmSha256 && (
              <div>
                <div className="text-[11px] text-slate-400">WASM SHA-256</div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-slate-300">
                  {health.wasmSha256}
                </div>
              </div>
            )}

            {health?.ttl && (
              <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#070513] px-3 py-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" />
                  Storage TTL (Instance + WASM)
                </span>
                <span className="font-mono text-[11px] font-semibold text-emerald-300">
                  Ledger #{health.ttl.instanceLiveUntilLedger?.toLocaleString() || '—'} (~
                  {health.ttl.estimatedDaysRemaining ?? '—'}d)
                </span>
              </div>
            )}

            {health?.stellarRegistry && (
              <div className="space-y-1 rounded-xl border border-violet-400/25 bg-violet-500/10 p-3">
                <div className="flex items-center gap-1.5 font-semibold text-violet-100">
                  <CheckCircle2 className="h-3.5 w-3.5 text-violet-300" />
                  Stellar Registry: {health.stellarRegistry.packageName}@{health.stellarRegistry.version}
                </div>
                <p className="text-[11px] text-violet-200/80">
                  {health.stellarRegistry.channelDisclosure ||
                    'Published in the public `unverified` Testnet Registry namespace (permissionless channel, not an SDF audit endorsement).'}
                </p>
              </div>
            )}
          </div>

          {/* Verifier Engine Disclosure */}
          {health?.verifier && (
            <div className="space-y-1.5 rounded-2xl border border-amber-400/30 bg-amber-500/10 p-4">
              <div className="flex items-center gap-1.5 font-bold text-amber-200">
                <Info className="h-4 w-4 text-amber-300" />
                Verifier Engine:{' '}
                {health.verifier.mode === 'live_llm'
                  ? `Live LLM (${health.verifier.model})`
                  : 'Deterministic Demo'}
              </div>
              <p className="leading-relaxed text-amber-100/85">{health.verifier.honestDisclosure}</p>
            </div>
          )}

          {/* Browser P-256 Passkey Identity (No localStorage private keys!) */}
          <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-bold text-white">
                <Fingerprint className="h-4 w-4 text-emerald-400" />
                Alice&apos;s P-256 Passkey (secp256r1)
              </div>
              {passkey && (
                <button
                  type="button"
                  onClick={onClearPasskey}
                  className="text-[11px] font-medium text-slate-400 hover:text-rose-300"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="text-slate-300">
              Private keys are <strong className="text-white">never</strong> exported or saved in{' '}
              <code className="font-mono text-sky-300">localStorage</code>. Choose hardware WebAuthn
              OR an explicit opt-in non-extractable in-memory Demo P-256 key.
            </p>

            {passkey ? (
              <div className="space-y-1 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 font-mono text-[11px] text-emerald-200">
                <div className="font-sans font-semibold text-emerald-100">
                  Active Key: {passkey.label} ({passkey.mode})
                </div>
                <div className="break-all text-[10px] text-emerald-300/90">
                  Fingerprint: {passkey.fingerprint}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-slate-400">
                No browser key active yet (default server demo key:{' '}
                <code className="font-mono text-slate-300">
                  {health?.accounts?.maintainer.defaultPasskeyFingerprint?.slice(0, 10) || '—'}
                </code>
                ).
              </div>
            )}

            {pkError && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-[11px] text-rose-200">
                {pkError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => runPk('webauthn', onRegisterWebAuthn)}
                className="orbital-glow-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
              >
                <Fingerprint className="h-3.5 w-3.5" />
                {busy === 'webauthn' ? 'Prompting…' : 'Real WebAuthn'}
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => runPk('demo', onCreateDemoP256)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-45"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {busy === 'demo' ? 'Generating…' : 'Demo P-256 (RAM)'}
              </button>
            </div>
          </div>

          {/* Live Testnet Demo Accounts & SAC Balances */}
          {health?.accounts && (
            <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">Testnet SAC Balances (Live RPC)</span>
                <span className="text-[10px] text-slate-400">USDC = Self-Issued Testnet SAC</span>
              </div>
              {[
                { key: 'escrow', label: 'ProofPayEscrow Contract', pub: health.contractId },
                { key: 'maintainer', label: 'Alice (Maintainer)', pub: health.accounts.maintainer.publicKey },
                { key: 'contributor', label: 'Bob (Contributor)', pub: health.accounts.contributor.publicKey },
                { key: 'sponsor', label: 'Fee-Bump Sponsor', pub: health.accounts.sponsor.publicKey },
              ].map((row) => {
                const bal = health.balances?.[row.key];
                return (
                  <div
                    key={row.key}
                    className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-[#070513] px-3 py-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-100">{row.label}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {row.pub ? `${row.pub.slice(0, 8)}…${row.pub.slice(-6)}` : '—'}
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] tabular-nums">
                      <div className="font-semibold text-white">
                        {bal?.XLM === null || bal?.XLM === undefined
                          ? 'Unknown XLM'
                          : `${Number(bal.XLM).toLocaleString()} XLM`}
                      </div>
                      <div className="text-sky-300">
                        {bal?.USDC === null || bal?.USDC === undefined
                          ? 'Unknown USDC'
                          : `${Number(bal.USDC).toLocaleString()} USDC`}
                      </div>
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
