import React from 'react';
import { CheckCircle2, Coins, FileCheck2, Layers } from 'lucide-react';
import type { BountyItem, HealthData } from '../types';
import { getBountyExpiry } from './BountyBoard';

interface MetricsRowProps {
  bounties: BountyItem[];
  health: HealthData | null;
  chainTimeSecs: number;
}

function sumStroopsDisplay(items: BountyItem[]): string {
  const total = items.reduce((acc, b) => acc + BigInt(b.amountStroops || '0'), 0n);
  const whole = total / 10_000_000n;
  const frac = (total % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole.toLocaleString()}.${frac}` : whole.toLocaleString();
}

export const MetricsRow: React.FC<MetricsRowProps> = ({ bounties, health, chainTimeSecs }) => {
  const activeStatuses = new Set(['Open', 'Submitted', 'VerifiedPassed', 'VerifiedFailed', 'Disputed']);
  const activeCount = bounties.filter(
    (b) => activeStatuses.has(b.status) && !getBountyExpiry(b, chainTimeSecs).isExpired
  ).length;
  const totalVerdicts = bounties.reduce(
    (acc, b) =>
      acc +
      (b.roundsSummary
        ? b.roundsSummary.filter((r) => r.outcome === 'PASSED' || r.outcome === 'FAILED').length
        : b.reportSha256Hex
          ? 1
          : 0),
    0
  );
  const settledBounties = bounties.filter((b) => b.status === 'Released');

  const escrowXlm = health?.balances?.escrow?.XLM;
  const escrowUsdc = health?.balances?.escrow?.USDC;
  const escrowText =
    escrowXlm === null || escrowXlm === undefined
      ? 'Syncing…'
      : `${Number(escrowXlm).toLocaleString()} XLM${
          escrowUsdc && Number(escrowUsdc) > 0 ? ` · ${Number(escrowUsdc).toLocaleString()} USDC` : ''
        }`;

  const settledXlm = sumStroopsDisplay(settledBounties.filter((b) => b.tokenSymbol === 'XLM'));
  const settledUsdc = sumStroopsDisplay(settledBounties.filter((b) => b.tokenSymbol === 'USDC'));
  const ttlDays = health?.ttl?.estimatedDaysRemaining;

  const items = [
    {
      icon: Coins,
      iconClass: 'text-violet-300',
      label: 'Active Escrow',
      value: escrowText,
      valueClass: 'text-white',
      bars: [10, 16, 24, 19],
      barClass: 'orbital-telemetry-bar',
    },
    {
      icon: CheckCircle2,
      iconClass: 'text-emerald-300',
      label: 'Verified Payouts',
      value: `${settledXlm} XLM · ${settledUsdc} USDC`,
      valueClass: 'text-white',
      bars: [12, 18, 22, 26],
      barClass: 'orbital-telemetry-bar-emerald',
    },
    {
      icon: Layers,
      iconClass: 'text-sky-300',
      label: 'Bounties',
      value: `${bounties.length} total (${activeCount} open)`,
      valueClass: 'text-white',
      bars: [14, 22, 16, 20],
      barClass: 'orbital-telemetry-bar',
    },
    {
      icon: FileCheck2,
      iconClass: 'text-cyan-300',
      label: 'SHA-256 Audits',
      value: `${totalVerdicts} anchored`,
      valueClass: 'text-sky-300',
      badge: ttlDays ? `${ttlDays}d TTL` : 'Testnet',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.label}
            className="flex items-end justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <Icon className={`h-3.5 w-3.5 shrink-0 ${item.iconClass}`} />
                <span className="truncate">{item.label}</span>
              </div>
              <div
                className={`mt-1.5 truncate font-mono text-[15px] font-bold tracking-tight tabular-nums ${item.valueClass}`}
              >
                {item.value}
              </div>
            </div>

            {item.bars ? (
              <div className="flex h-6 shrink-0 items-end gap-[3px]" aria-hidden="true">
                {item.bars.map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${h}px` }}
                    className={`block w-1 rounded-sm ${item.barClass}`}
                  />
                ))}
              </div>
            ) : (
              <span className="shrink-0 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                {item.badge}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};
