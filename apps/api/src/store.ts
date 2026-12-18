import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './config.js';
import type { PullRequestSnapshot } from './github.js';
import type { VerificationReport } from './verifier.js';

export type SigningMethodLabel =
  | 'webauthn_browser'
  | 'webcrypto_demo'
  | 'server_demo_passkey'
  | 'stellar_local_demo'
  | 'permissionless_sponsor'
  | 'verifier_oracle';

export interface TxReceipt {
  action: string;
  txHash: string;
  innerTxHash?: string;
  ledger: number;
  explorerUrl: string;
  sponsoredBy?: string;
  signingMethod: SigningMethodLabel;
  viaPasskey?: boolean;
  feeChargedStroops?: string;
  timestamp: string;
}

export interface RoundArchive {
  round: number;
  pr: PullRequestSnapshot;
  report?: VerificationReport;
  reportSha256Hex?: string;
  verdictTxHash?: string;
  submittedAt: string;
  verifiedAt?: string;
}

export interface PersistedEventItem {
  id: string;
  type: string;
  bountyId: number | null;
  txHash: string;
  ledger: number;
  ledgerClosedAt: string;
  explorerUrl: string;
  data: Record<string, unknown>;
}

export interface StoredBountyMeta {
  id: number;
  title: string;
  description: string;
  repoRef: string;
  repoId?: number;
  issueUrl: string;
  importedFromGitHub?: boolean;
  tokenSymbol: 'XLM' | 'USDC' | string;
  amountDisplay: string;
  amountStroops: string;
  criteria: string[];
  criteriaHashHex: string;
  submissionWindowSecs: number;
  reviewWindowSecs: number;
  challengeWindowSecs: number;
  disputeWindowSecs: number;
  passkeyBound: boolean;
  passkeyFingerprint?: string;
  passkeySource?: 'webauthn_browser' | 'webcrypto_demo' | 'server_demo_passkey';
  latestRound?: number;
  latestPr?: PullRequestSnapshot;
  latestReport?: VerificationReport;
  reportSha256Hex?: string;
  needsReviewReason?: string;
  rounds: Record<string, RoundArchive>;
  disputeReason?: string;
  disputeReasonHashHex?: string;
  disputeSigningMethod?: SigningMethodLabel;
  resolutionNote?: string;
  resolutionHashHex?: string;
  txHistory: TxReceipt[];
  createdAt: string;
}

interface StoreShape {
  schemaVersion: 2;
  contractId: string;
  eventsCursor?: string;
  lastSyncedLedger?: number;
  lastSyncedAt?: string;
  retentionGapDetected?: boolean;
  events: PersistedEventItem[];
  bounties: Record<string, StoredBountyMeta>;
}

const DEFAULT_DATA_DIR = path.join(REPO_ROOT, 'apps/api/data/contracts');
const DEFAULT_SEED_FILE = path.join(REPO_ROOT, 'deployments/testnet-seed.json');

function sanitizeContractId(contractId: string): string {
  return contractId.replace(/[^A-Za-z0-9_-]/g, '_');
}

/**
 * Atomic, per-contract local JSON store.
 * Writes via `<file>.tmp` + fsync + rename while preserving `<file>.bak` so crashes never corrupt state
 * and contract redeployments never clobber previous contract archives.
 * On fresh clones without `apps/api/data/`, auto-seeds non-sensitive public metadata/reports/events
 * from `deployments/testnet-seed.json` when `contractId` matches.
 */
export class LocalStore {
  public readonly filePath: string;
  private data: StoreShape;

  constructor(contractId: string, dataDir = DEFAULT_DATA_DIR, seedFilePath = DEFAULT_SEED_FILE) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, `${sanitizeContractId(contractId)}.json`);

    if (fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as StoreShape;
        if (parsed && parsed.contractId === contractId && parsed.bounties) {
          this.data = {
            schemaVersion: 2,
            contractId,
            eventsCursor: parsed.eventsCursor,
            lastSyncedLedger: parsed.lastSyncedLedger,
            lastSyncedAt: parsed.lastSyncedAt,
            retentionGapDetected: parsed.retentionGapDetected,
            events: Array.isArray(parsed.events) ? parsed.events : [],
            bounties: parsed.bounties,
          };
          return;
        }
      } catch {
        // Quarantine corrupt store file instead of silently erasing it
        const corruptPath = `${this.filePath}.corrupt.${Date.now()}`;
        try {
          fs.renameSync(this.filePath, corruptPath);
        } catch {
          // ignore
        }
      }
    }

    // Auto-seed from committed public read-only snapshot on fresh clones
    if (seedFilePath && fs.existsSync(seedFilePath)) {
      try {
        const seeded = JSON.parse(fs.readFileSync(seedFilePath, 'utf8')) as StoreShape;
        if (seeded && seeded.contractId === contractId && seeded.bounties) {
          this.data = {
            schemaVersion: 2,
            contractId,
            eventsCursor: seeded.eventsCursor,
            lastSyncedLedger: seeded.lastSyncedLedger,
            lastSyncedAt: seeded.lastSyncedAt,
            retentionGapDetected: Boolean(seeded.retentionGapDetected),
            events: Array.isArray(seeded.events) ? seeded.events : [],
            bounties: seeded.bounties,
          };
          this.save();
          return;
        }
      } catch {
        // Ignore malformed seed file and fall back to empty store
      }
    }

    this.data = {
      schemaVersion: 2,
      contractId,
      events: [],
      bounties: {},
    };
    this.save();
  }

  private save() {
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
    const bakPath = `${this.filePath}.bak`;
    const serialized = JSON.stringify(this.data, null, 2);

    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeFileSync(fd, serialized, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    if (fs.existsSync(this.filePath)) {
      try {
        fs.copyFileSync(this.filePath, bakPath);
      } catch {
        // best effort backup
      }
    }
    fs.renameSync(tmpPath, this.filePath);
  }

  getAll(): StoredBountyMeta[] {
    return Object.values(this.data.bounties).sort((a, b) => b.id - a.id);
  }

  get(id: number): StoredBountyMeta | undefined {
    return this.data.bounties[String(id)];
  }

  upsert(meta: StoredBountyMeta): StoredBountyMeta {
    this.data.bounties[String(meta.id)] = meta;
    this.save();
    return meta;
  }

  update(id: number, patch: Partial<StoredBountyMeta>): StoredBountyMeta | undefined {
    const existing = this.get(id);
    if (!existing) return undefined;
    const updated: StoredBountyMeta = { ...existing, ...patch };
    this.data.bounties[String(id)] = updated;
    this.save();
    return updated;
  }

  saveRound(id: number, roundArchive: RoundArchive) {
    const existing = this.get(id);
    if (!existing) return;
    existing.rounds = existing.rounds || {};
    existing.rounds[String(roundArchive.round)] = roundArchive;
    existing.latestRound = roundArchive.round;
    existing.latestPr = roundArchive.pr;
    if (roundArchive.report) {
      existing.latestReport = roundArchive.report;
      existing.reportSha256Hex = roundArchive.reportSha256Hex;
    }
    this.data.bounties[String(id)] = existing;
    this.save();
  }

  getRound(id: number, round: number): RoundArchive | undefined {
    return this.get(id)?.rounds?.[String(round)];
  }

  appendTx(id: number, receipt: TxReceipt) {
    const existing = this.get(id);
    if (!existing) return;
    existing.txHistory = [receipt, ...(existing.txHistory || [])];
    this.data.bounties[String(id)] = existing;
    this.save();
  }

  // -------------------------------------------------------------------------
  // Cursor-based persistent event log (never loses events after 11h RPC window)
  // -------------------------------------------------------------------------

  getEventState() {
    return {
      cursor: this.data.eventsCursor,
      lastSyncedLedger: this.data.lastSyncedLedger,
      lastSyncedAt: this.data.lastSyncedAt,
      retentionGapDetected: Boolean(this.data.retentionGapDetected),
      events: this.data.events,
    };
  }

  mergeEvents(
    incoming: PersistedEventItem[],
    meta: {
      cursor?: string;
      lastSyncedLedger?: number;
      retentionGapDetected?: boolean;
    }
  ): PersistedEventItem[] {
    const byId = new Map<string, PersistedEventItem>();
    for (const ev of this.data.events) {
      byId.set(ev.id, ev);
    }
    for (const ev of incoming) {
      byId.set(ev.id, ev);
    }
    const merged = Array.from(byId.values()).sort((a, b) => {
      if (b.ledger !== a.ledger) return b.ledger - a.ledger;
      return b.id.localeCompare(a.id);
    });

    this.data.events = merged;
    if (meta.cursor) this.data.eventsCursor = meta.cursor;
    if (meta.lastSyncedLedger) this.data.lastSyncedLedger = meta.lastSyncedLedger;
    if (meta.retentionGapDetected !== undefined) {
      this.data.retentionGapDetected = meta.retentionGapDetected;
    }
    this.data.lastSyncedAt = new Date().toISOString();
    this.save();
    return merged;
  }
}
