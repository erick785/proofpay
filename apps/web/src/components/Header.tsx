import React from 'react';
import { BookOpen, LayoutGrid, Plus } from 'lucide-react';
import type { HealthData, RoleId } from '../types';
import type { ActiveBrowserPasskey } from '../passkey';

interface HeaderProps {
  health: HealthData | null;
  activeView: 'bounties' | 'ledger';
  onViewChange: (view: 'bounties' | 'ledger') => void;
  role: RoleId;
  onRoleChange: (role: RoleId) => void;
  passkey: ActiveBrowserPasskey | null;
  onOpenProofDrawer: () => void;
  onOpenCreate: () => void;
}

const ROLES: Array<{
  id: RoleId;
  short: string;
  activeLabel: string;
  dotClass: string;
  activePillClass: string;
  title: string;
}> = [
  {
    id: 'maintainer',
    short: 'Alice',
    activeLabel: 'Maintainer · Alice',
    dotClass: 'bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.9)]',
    activePillClass:
      'bg-violet-500/20 text-violet-100 ring-1 ring-violet-400/45 shadow-[0_0_14px_-4px_rgba(139,92,246,0.6)]',
    title: 'Maintainer: Fund bounties & dispute with Passkey (Demo Signer)',
  },
  {
    id: 'contributor',
    short: 'Bob',
    activeLabel: 'Contributor · Bob',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]',
    activePillClass:
      'bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/45 shadow-[0_0_14px_-4px_rgba(16,185,129,0.55)]',
    title: 'Contributor: Submit PRs & run AI audit (Demo Signer)',
  },
  {
    id: 'arbiter',
    short: 'Carol',
    activeLabel: 'Arbiter · Carol',
    dotClass: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]',
    activePillClass:
      'bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/45 shadow-[0_0_14px_-4px_rgba(245,158,11,0.55)]',
    title: 'Arbiter: Resolve disputed bounties (Demo Signer)',
  },
];

export const Header: React.FC<HeaderProps> = ({
  health,
  activeView,
  onViewChange,
  role,
  onRoleChange,
  passkey,
  onOpenProofDrawer,
  onOpenCreate,
}) => {
  const isLiveLlm = health?.verifier.mode === 'live_llm';
  const canSign = Boolean(health?.canSign);

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#04030A]/75 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4">
        {/* Left: Conic Orbital Brand */}
        <button
          type="button"
          onClick={() => onViewChange('bounties')}
          className="flex shrink-0 items-center gap-2.5 text-left transition hover:opacity-90"
        >
          <span className="orbital-ring-icon shrink-0" aria-hidden="true" />
          <span className="text-[15px] font-extrabold tracking-tight text-white">ProofPay</span>
        </button>

        {/* Center: Floating Frosted Pill Dock */}
        <nav
          aria-label="Primary"
          className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] p-1 backdrop-blur-xl"
        >
          <button
            type="button"
            onClick={() => onViewChange('bounties')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'bounties'
                ? 'orbital-dock-active text-white'
                : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Bounties
          </button>
          <button
            type="button"
            onClick={() => onViewChange('ledger')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'ledger'
                ? 'orbital-dock-active text-white'
                : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            My Ledger
          </button>
        </nav>

        {/* Right: On-Chain Proof Pill + Role-Colored Switcher + Glowing CTA */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenProofDrawer}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-slate-200 backdrop-blur-md transition hover:border-violet-400/45 hover:bg-violet-500/10"
            title="Inspect live Stellar Testnet Contract ID, Stellar Registry, WASM SHA-256, TTL & Passkey controls"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                health?.rpcReachable === false
                  ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                  : 'animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
              }`}
            />
            <span className="font-semibold text-slate-100">Testnet</span>
            <span className="text-slate-600">·</span>
            <span className={`font-semibold ${isLiveLlm ? 'text-emerald-300' : 'text-amber-300'}`}>
              {isLiveLlm ? 'Live LLM' : 'Demo'}
            </span>
            {passkey && (
              <>
                <span className="text-slate-600">·</span>
                <span className="font-mono text-[11px] text-emerald-300">
                  P-256 {passkey.fingerprint.slice(0, 4)}
                </span>
              </>
            )}
          </button>

          {/* Role-Colored Demo Signer Switcher */}
          <div
            className="hidden items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-1 backdrop-blur-md md:flex"
            title="Local Demo Signer — switch active Testnet role"
          >
            {ROLES.map((item) => {
              const active = role === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onRoleChange(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? item.activePillClass
                      : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                  }`}
                  title={item.title}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active ? item.dotClass : 'bg-slate-600'
                    }`}
                  />
                  {active ? item.activeLabel : item.short}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenCreate}
            disabled={!canSign || role !== 'maintainer'}
            title={
              !canSign
                ? 'Read-only mode: run npm run deploy:testnet to generate local Testnet keys'
                : role !== 'maintainer'
                  ? 'Switch active role to Maintainer · Alice to fund a new bounty'
                  : 'Create and fund a new escrowed bounty'
            }
            className="orbital-glow-btn inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            New Bounty
          </button>
        </div>
      </div>

      {/* Compact Mobile/Narrow-Screen Role Switcher (< 768px) */}
      <div className="border-t border-white/[0.06] px-4 py-1.5 md:hidden">
        <div
          className="mx-auto flex max-w-7xl items-center justify-center gap-1"
          title="Local Demo Signer — switch active Testnet role"
        >
          {ROLES.map((item) => {
            const active = role === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onRoleChange(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  active
                    ? item.activePillClass
                    : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                }`}
                title={item.title}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    active ? item.dotClass : 'bg-slate-600'
                  }`}
                />
                {active ? item.activeLabel : item.short}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
};
