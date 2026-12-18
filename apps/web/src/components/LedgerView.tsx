import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Coins, ExternalLink, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { HealthData, LedgerData, RoleId } from '../types';
import { statusBadgeClass, statusDisplayLabel } from './BountyBoard';
import { EventAuditTrail } from './EventAuditTrail';

interface LedgerViewProps {
  health: HealthData | null;
  role: RoleId;
  onOpenBounty: (bountyId: number) => void;
}

function roleToLedgerFilter(role: RoleId): 'all' | 'maintainer' | 'contributor' {
  if (role === 'maintainer') return 'maintainer';
  if (role === 'contributor') return 'contributor';
  return 'all';
}

export const LedgerView: React.FC<LedgerViewProps> = ({ health, role, onOpenBounty }) => {
  const [filter, setFilter] = useState<'all' | 'maintainer' | 'contributor'>(() =>
    roleToLedgerFilter(role)
  );
  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFilter(roleToLedgerFilter(role));
  }, [role]);

  const load = async (targetFilter = filter) => {
    setLoading(true);
    try {
      const data = await api.getLedger(targetFilter);
      setLedger(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(filter);
  }, [filter]);

  const bountyTokenMap = useMemo(() => {
    const map: Record<number, string> = {};
    for (const r of ledger?.rows || []) {
      map[r.bountyId] = r.tokenSymbol;
    }
    return map;
  }, [ledger?.rows]);

  const tokenAddressMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (health?.tokens?.XLM?.contractId) map[health.tokens.XLM.contractId] = 'XLM';
    if (health?.tokens?.USDC?.contractId) map[health.tokens.USDC.contractId] = 'USDC';
    return map;
  }, [health?.tokens]);

  const xlm = ledger?.assets?.XLM || { locked: '0', paidOut: '0', received: '0', refunded: '0' };
  const usdc = ledger?.assets?.USDC || { locked: '0', paidOut: '0', received: '0', refunded: '0' };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-white">
            <span className="orbital-grad-text">My Ledger</span>
          </h1>
          <p className="text-xs text-slate-400">
            Your locked, paid, received, and refunded bounty balances on Stellar Testnet.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1 backdrop-blur-md">
            {[
              { id: 'all' as const, label: 'All Activity' },
              { id: 'maintainer' as const, label: 'Posted by Alice' },
              { id: 'contributor' as const, label: 'Submitted by Bob' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  filter === t.id
                    ? 'orbital-dock-active text-white'
                    : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => load(filter)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Glowing Orbital Ledger Deck */}
      <div className="orbital-deck space-y-5 rounded-2xl p-4 sm:p-5">
        {/* Per-Asset Breakdown: XLM vs USDC */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            {
              symbol: 'XLM',
              subtitle: 'Stellar Lumens (Testnet Native SAC)',
              stats: xlm,
              badge: 'bg-violet-500/20 text-violet-300 ring-violet-400/35',
            },
            {
              symbol: 'USDC',
              subtitle: 'USDC (Self-Issued Testnet SAC)',
              stats: usdc,
              badge: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35',
            },
          ].map((asset) => (
            <div
              key={asset.symbol}
              className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.03] p-4"
            >
              <div className="flex items-center gap-2.5">
                <span className={`rounded-lg p-1.5 ring-1 ${asset.badge}`}>
                  <Coins className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white">{asset.symbol} Ledger</h2>
                  <p className="text-[11px] text-slate-400">{asset.subtitle}</p>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded-lg border border-white/[0.06] bg-[#070513] p-2">
                  <div className="text-[10px] font-medium uppercase text-slate-400">Locked</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {asset.stats.locked}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/10 p-2">
                  <div className="text-[10px] font-medium uppercase text-emerald-300">Paid Out</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-200 tabular-nums">
                    {asset.stats.paidOut}
                  </div>
                </div>
                <div className="rounded-lg border border-sky-400/20 bg-sky-500/10 p-2">
                  <div className="text-[10px] font-medium uppercase text-sky-300">Received</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-sky-200 tabular-nums">
                    {asset.stats.received}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-2">
                  <div className="text-[10px] font-medium uppercase text-amber-300">Refunded</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-amber-200 tabular-nums">
                    {asset.stats.refunded}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Bounty Settlement Table */}
        <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#070513]/85">
          <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
            <h3 className="text-xs font-bold text-white">
              Escrow Settlement Positions ({ledger?.count ?? 0})
            </h3>
            {ledger?.lastSyncedLedger && (
              <span className="font-mono text-[11px] text-slate-400">
                Cursor synced at Ledger #{ledger.lastSyncedLedger.toLocaleString()}
              </span>
            )}
          </div>
          {!ledger || ledger.rows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No matching bounty positions for this filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] bg-white/[0.03] text-[11px] font-semibold text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Bounty</th>
                    <th className="px-4 py-2.5">Repo</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5">Latest TX</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {ledger.rows.map((row) => (
                    <tr key={row.bountyId} className="transition hover:bg-white/[0.03]">
                      <td className="px-4 py-2.5 font-semibold text-slate-100">
                        <span className="mr-1.5 font-mono text-slate-500">#{row.bountyId}</span>
                        {row.title}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                        {row.repoRef}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${statusBadgeClass(row.status)}`}
                        >
                          {statusDisplayLabel(row.status)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-white tabular-nums">
                        {row.amountDisplay}{' '}
                        <span className="text-sky-300">{row.tokenSymbol}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        {row.latestTx ? (
                          <a
                            href={row.latestTx.explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-300 hover:text-sky-200 hover:underline"
                          >
                            {row.latestTx.txHash.slice(0, 8)}…{row.latestTx.txHash.slice(-4)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenBounty(row.bountyId)}
                          className="inline-flex items-center gap-1 font-semibold text-violet-300 hover:text-sky-300"
                        >
                          Open
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Collapsible Human-Readable On-Chain Audit Log (5 most recent by default) */}
        <EventAuditTrail
          events={ledger?.events || []}
          bountyTokenMap={bountyTokenMap}
          tokenAddressMap={tokenAddressMap}
          loading={loading}
          lastSyncedLedger={ledger?.lastSyncedLedger}
          retentionGapDetected={ledger?.retentionGapDetected}
          onRefresh={() => load(filter)}
          title="On-Chain Audit Log"
          initialVisibleCount={5}
        />
      </div>
    </div>
  );
};
