import crypto from 'node:crypto';
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  DeploymentManifest,
  LocalKeys,
  NETWORK_PASSPHRASE,
  RPC_URL,
  loadLocalKeys,
  loadManifest,
} from './config.js';
import type { LocalStore, PersistedEventItem } from './store.js';

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

export type BountyStatusLabel =
  | 'Open'
  | 'Submitted'
  | 'VerifiedPassed'
  | 'VerifiedFailed'
  | 'Disputed'
  | 'Released'
  | 'Refunded'
  | 'Cancelled'
  | 'Unknown';

const STATUS_NAMES: BountyStatusLabel[] = [
  'Open',
  'Submitted',
  'VerifiedPassed',
  'VerifiedFailed',
  'Disputed',
  'Released',
  'Refunded',
  'Cancelled',
];

export interface OnChainBounty {
  id: number;
  maintainer: string;
  contributor: string | null;
  arbiter: string;
  tokenAddress: string;
  tokenSymbol: 'XLM' | 'USDC' | 'UNKNOWN';
  amountStroops: string;
  amountDisplay: string;
  repoRef: string;
  criteriaHashHex: string;
  submissionDeadline: number;
  reviewDeadline: number;
  challengeWindowSecs: number;
  challengeDeadline: number;
  disputeWindowSecs: number;
  disputeDeadline: number;
  status: BountyStatusLabel;
  prRef: string;
  commitSha: string;
  submissionCount: number;
  verdictScore: number;
  reportSha256Hex: string | null;
  reportRef: string;
  passkeyEnabled: boolean;
  passkeyPubKeyHex: string | null;
  passkeyNonce: number;
  disputeReasonHashHex: string | null;
  disputedViaPasskey: boolean;
  resolutionHashHex: string | null;
  createdAt: number;
  verifiedAt: number;
  settledAt: number;
}

export interface WebAuthnAssertionInput {
  authenticatorDataHex: string;
  clientDataJsonHex: string;
  signatureHex: string;
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name || 'Unknown error';
  }
  if (typeof err === 'string') {
    return err;
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      const code = rec.code !== undefined ? `RPC ${String(rec.code)}: ` : '';
      return `${code}${rec.message}`;
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      return rec.error;
    }
    if (rec.error && typeof rec.error === 'object') {
      return formatErrorMessage(rec.error);
    }
    try {
      const serialized = JSON.stringify(err);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // ignore circular JSON
    }
  }
  return String(err);
}

function isTransientRpcError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('eai_again') ||
    lower.includes('socket hang up') ||
    lower.includes('timeout') ||
    lower.includes('account not found') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('429') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('rpc -32')
  );
}

export function explorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function formatStroops(stroops: bigint | string): string {
  const val = typeof stroops === 'bigint' ? stroops : BigInt(stroops);
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  const formatted = frac ? `${whole}.${frac}` : whole.toString();
  return negative ? `-${formatted}` : formatted;
}

export function parseToStroops(amountStr: string, maxAmount = 5000): bigint {
  const clean = amountStr.trim();
  if (!/^\d{1,9}(\.\d{1,7})?$/.test(clean)) {
    throw new Error('Amount must be a positive number with up to 7 decimal places.');
  }
  const [whole, frac = ''] = clean.split('.');
  const stroops = BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, '0'));
  if (stroops <= 0n) throw new Error('Amount must be greater than 0.');
  const maxStroops = BigInt(maxAmount) * 10_000_000n;
  if (stroops > maxStroops) {
    throw new Error(`Demo safety cap: single bounty cannot exceed ${maxAmount} tokens.`);
  }
  return stroops;
}

export function computeDedupKeys(
  baseRepo: string,
  prNumber: number,
  commitSha: string
): { prDedupBuf: Buffer; commitDedupBuf: Buffer } {
  const normRepo = baseRepo.trim().toLowerCase();
  const prDedupBuf = crypto
    .createHash('sha256')
    .update(`PROOFPAY:PR:${normRepo}#${prNumber}`, 'utf8')
    .digest();
  const commitDedupBuf = crypto
    .createHash('sha256')
    .update(`PROOFPAY:COMMIT:${normRepo}@${commitSha.trim().toLowerCase()}`, 'utf8')
    .digest();
  return { prDedupBuf, commitDedupBuf };
}

function bytesToHex(val: unknown): string | null {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val.toString('hex');
  if (val instanceof Uint8Array) return Buffer.from(val).toString('hex');
  return null;
}

function decodeStatus(raw: unknown): BountyStatusLabel {
  if (typeof raw === 'number' && raw >= 0 && raw < STATUS_NAMES.length) {
    return STATUS_NAMES[raw];
  }
  if (typeof raw === 'string' && STATUS_NAMES.includes(raw as BountyStatusLabel)) {
    return raw as BountyStatusLabel;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string' && STATUS_NAMES.includes(raw[0] as BountyStatusLabel)) {
    return raw[0] as BountyStatusLabel;
  }
  return 'Unknown';
}

function toJsonSafe(val: unknown): unknown {
  if (typeof val === 'bigint') return val.toString();
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return Buffer.from(val).toString('hex');
  if (Array.isArray(val)) return val.map(toJsonSafe);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = toJsonSafe(v);
    }
    return out;
  }
  return val;
}

export class StellarEscrowClient {
  public readonly server: rpc.Server;
  public readonly manifest: DeploymentManifest | null;
  private readonly keys: LocalKeys | null;
  private readonly signerQueues = new Map<string, Promise<unknown>>();

  constructor(opts?: {
    server?: rpc.Server;
    manifest?: DeploymentManifest | null;
    keys?: LocalKeys | null;
  }) {
    this.server = opts?.server ?? new rpc.Server(RPC_URL);
    this.manifest = opts && 'manifest' in opts ? opts.manifest ?? null : loadManifest();
    this.keys = opts && 'keys' in opts ? opts.keys ?? null : loadLocalKeys();
  }

  get contractId(): string {
    if (!this.manifest) {
      throw new Error('Deployment manifest missing. Run `npm run deploy:testnet` first.');
    }
    return this.manifest.contractId;
  }

  get canSign(): boolean {
    if (!this.keys || !this.manifest) return false;
    // Refuse signing if local keys do not match the manifest's public keys!
    try {
      const mPub = Keypair.fromSecret(this.keys.maintainerSecret).publicKey();
      const vPub = Keypair.fromSecret(this.keys.verifierSecret).publicKey();
      return (
        mPub === this.manifest.accounts.maintainer.publicKey &&
        vPub === this.manifest.accounts.verifier.publicKey
      );
    } catch {
      return false;
    }
  }

  /**
   * Serializes Soroban writes per Stellar signing account to avoid `tx_bad_seq` collisions.
   */
  private enqueueFor<T>(queueKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.signerQueues.get(queueKey) || Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.signerQueues.set(queueKey, next);
    return next;
  }

  private getKeypair(role: 'admin' | 'maintainer' | 'contributor' | 'verifier' | 'arbiter' | 'sponsor'): Keypair {
    if (!this.keys || !this.canSign) {
      throw new Error(
        'Local Testnet keys missing or mismatched with deployments/testnet.json. Run `npm run deploy:testnet`.'
      );
    }
    const map = {
      admin: this.keys.adminSecret,
      maintainer: this.keys.maintainerSecret,
      contributor: this.keys.contributorSecret,
      verifier: this.keys.verifierSecret,
      arbiter: this.keys.arbiterSecret,
      sponsor: this.keys.sponsorSecret,
    };
    return Keypair.fromSecret(map[role]);
  }

  private async pollTx(txHash: string) {
    for (let i = 0; i < 45; i++) {
      const res = await this.server.getTransaction(txHash);
      if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        let feeChargedStroops: string | undefined;
        try {
          if (res.resultXdr) {
            feeChargedStroops = String(res.resultXdr.feeCharged);
          }
        } catch {
          feeChargedStroops = undefined;
        }
        return {
          txHash,
          ledger: res.ledger,
          explorerUrl: explorerTxUrl(txHash),
          feeChargedStroops,
          value: res.returnValue ? scValToNative(res.returnValue) : undefined,
        };
      }
      if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Soroban TX ${txHash} failed on ledger ${res.ledger}`);
      }
      await new Promise((r) => setTimeout(r, 1400));
    }
    throw new Error(`Timed out waiting for Soroban TX ${txHash} (check ledger explorer before retrying)`);
  }

  async getLatestLedgerMeta(): Promise<{ sequence: number; closeTime: number }> {
    const latest = await this.server.getLatestLedger();
    // Estimate ledger close time accurately or fallback to wall clock
    return {
      sequence: latest.sequence,
      closeTime: Math.floor(Date.now() / 1000),
    };
  }

  async readView(method: string, args: xdr.ScVal[] = [], targetContractId?: string): Promise<unknown> {
    const cid = targetContractId || this.contractId;
    const sourcePub = this.manifest!.accounts.sponsor.publicKey;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        // Read-only Soroban simulations do not need an on-chain sequence number lookup;
        // using a synthetic Account(pubkey, "0") avoids unnecessary getAccount RPC round-trips
        // and prevents transient/unfunded "Account not found" errors on view queries.
        const source = new Account(sourcePub, '0');
        const tx = new TransactionBuilder(source, {
          fee: BASE_FEE,
          networkPassphrase: NETWORK_PASSPHRASE,
        })
          .addOperation(new Contract(cid).call(method, ...args))
          .setTimeout(30)
          .build();
        const sim = await this.server.simulateTransaction(tx);
        if (rpc.Api.isSimulationError(sim)) {
          throw new Error(sim.error);
        }
        return sim.result ? scValToNative(sim.result.retval) : undefined;
      } catch (err) {
        const msg = formatErrorMessage(err);
        if (attempt < 3 && isTransientRpcError(msg)) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
          continue;
        }
        throw err instanceof Error ? err : new Error(msg);
      }
    }
    return undefined;
  }

  async invokeDirect(
    signerRole: 'admin' | 'maintainer' | 'contributor' | 'verifier' | 'arbiter' | 'sponsor',
    method: string,
    args: xdr.ScVal[] = []
  ) {
    return this.enqueueFor(`direct:${signerRole}`, async () => {
      const signer = this.getKeypair(signerRole);
      const source = await this.server.getAccount(signer.publicKey());
      const tx = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(new Contract(this.contractId).call(method, ...args))
        .setTimeout(60)
        .build();

      const prepared = await this.server.prepareTransaction(tx);
      prepared.sign(signer);
      const sent = await this.server.sendTransaction(prepared);
      if (sent.status === 'ERROR') {
        throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult || sent)}`);
      }
      return this.pollTx(sent.hash);
    });
  }

  /**
   * Wraps user-signed inner Soroban TX in a real Stellar Fee-Bump transaction paid by Sponsor.
   * Uses a tight per-operation inclusion fee ceiling rather than multiplying the full inner resource fee.
   */
  async invokeSponsored(
    userRole: 'maintainer' | 'contributor' | 'arbiter',
    method: string,
    args: xdr.ScVal[] = []
  ) {
    return this.enqueueFor(`sponsored:${userRole}`, async () => {
      const user = this.getKeypair(userRole);
      const sponsor = this.getKeypair('sponsor');
      const source = await this.server.getAccount(user.publicKey());

      const innerTx = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(new Contract(this.contractId).call(method, ...args))
        .setTimeout(60)
        .build();

      const preparedInner = await this.server.prepareTransaction(innerTx);
      preparedInner.sign(user);

      // Tight inclusion base fee (1000 stroops/op) + SDK automatically adds inner Soroban resourceFee
      const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
        sponsor,
        '1000',
        preparedInner,
        NETWORK_PASSPHRASE
      );
      feeBumpTx.sign(sponsor);

      const sent = await this.server.sendTransaction(feeBumpTx);
      if (sent.status === 'ERROR') {
        throw new Error(`sendTransaction (FeeBump) ERROR: ${JSON.stringify(sent.errorResult || sent)}`);
      }
      const result = await this.pollTx(sent.hash);
      return {
        ...result,
        sponsoredBy: sponsor.publicKey(),
        innerTxHash: Buffer.from(preparedInner.hash()).toString('hex'),
      };
    });
  }

  async getBalances(): Promise<Record<string, { XLM: string | null; USDC: string | null }>> {
    if (!this.manifest) return {};
    const xlmCid = this.manifest.tokens.XLM.contractId;
    const usdcCid = this.manifest.tokens.USDC.contractId;

    const targets: Array<[string, string]> = [
      ['escrow', this.manifest.contractId],
      ['maintainer', this.manifest.accounts.maintainer.publicKey],
      ['contributor', this.manifest.accounts.contributor.publicKey],
      ['sponsor', this.manifest.accounts.sponsor.publicKey],
    ];

    const out: Record<string, { XLM: string | null; USDC: string | null }> = {};
    await Promise.all(
      targets.map(async ([label, addr]) => {
        const scAddr = Address.fromString(addr).toScVal();
        let xlm: string | null = null;
        let usdc: string | null = null;
        try {
          const v = await this.readView('balance', [scAddr], xlmCid);
          xlm = formatStroops(BigInt(String(v ?? 0)));
        } catch {
          xlm = null;
        }
        try {
          const v = await this.readView('balance', [scAddr], usdcCid);
          usdc = formatStroops(BigInt(String(v ?? 0)));
        } catch {
          usdc = null;
        }
        out[label] = { XLM: xlm, USDC: usdc };
      })
    );
    return out;
  }

  async getBountyCount(): Promise<number> {
    const raw = await this.readView('get_bounty_count');
    return Number(raw ?? 0);
  }

  async isDedupClaimed(prDedupBuf: Buffer, commitDedupBuf: Buffer): Promise<boolean> {
    const raw = await this.readView('is_dedup_claimed', [
      xdr.ScVal.scvBytes(prDedupBuf),
      xdr.ScVal.scvBytes(commitDedupBuf),
    ]);
    return Boolean(raw);
  }

  async getBounty(bountyId: number): Promise<OnChainBounty | null> {
    const raw = (await this.readView('get_bounty', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
    ])) as Record<string, unknown> | undefined | null;
    if (!raw) return null;

    const tokenAddr = String(raw.token_address);
    let tokenSymbol: 'XLM' | 'USDC' | 'UNKNOWN' = 'UNKNOWN';
    if (this.manifest && tokenAddr === this.manifest.tokens.XLM.contractId) {
      tokenSymbol = 'XLM';
    } else if (this.manifest && tokenAddr === this.manifest.tokens.USDC.contractId) {
      tokenSymbol = 'USDC';
    }

    const amountStroops = String(raw.amount ?? 0);
    const passkeyHex = bytesToHex(raw.passkey_pubkey);

    return {
      id: Number(raw.id),
      maintainer: String(raw.maintainer),
      contributor: raw.contributor ? String(raw.contributor) : null,
      arbiter: String(raw.arbiter),
      tokenAddress: tokenAddr,
      tokenSymbol,
      amountStroops,
      amountDisplay: formatStroops(amountStroops),
      repoRef: String(raw.repo_ref ?? ''),
      criteriaHashHex: bytesToHex(raw.criteria_hash) || '',
      submissionDeadline: Number(raw.submission_deadline ?? 0),
      reviewDeadline: Number(raw.review_deadline ?? 0),
      challengeWindowSecs: Number(raw.challenge_window_secs ?? 0),
      challengeDeadline: Number(raw.challenge_deadline ?? 0),
      disputeWindowSecs: Number(raw.dispute_window_secs ?? 0),
      disputeDeadline: Number(raw.dispute_deadline ?? 0),
      status: decodeStatus(raw.status),
      prRef: String(raw.pr_ref ?? ''),
      commitSha: String(raw.commit_sha ?? ''),
      submissionCount: Number(raw.submission_count ?? 0),
      verdictScore: Number(raw.verdict_score ?? 0),
      reportSha256Hex: bytesToHex(raw.report_sha256),
      reportRef: String(raw.report_ref ?? ''),
      passkeyEnabled: Boolean(passkeyHex),
      passkeyPubKeyHex: passkeyHex,
      passkeyNonce: Number(raw.passkey_nonce ?? 0),
      disputeReasonHashHex: bytesToHex(raw.dispute_reason_hash),
      disputedViaPasskey: Boolean(raw.disputed_via_passkey),
      resolutionHashHex: bytesToHex(raw.resolution_hash),
      createdAt: Number(raw.created_at ?? 0),
      verifiedAt: Number(raw.verified_at ?? 0),
      settledAt: Number(raw.settled_at ?? 0),
    };
  }

  async createBounty(params: {
    tokenSymbol: 'XLM' | 'USDC';
    amountStroops: bigint;
    repoRef: string;
    criteriaHashBuf: Buffer;
    submissionWindowSecs: number;
    reviewWindowSecs: number;
    challengeWindowSecs: number;
    disputeWindowSecs: number;
    passkeyPubKeyHex?: string | null;
  }) {
    const manifest = this.manifest!;
    const tokenAddr = manifest.tokens[params.tokenSymbol].contractId;
    const pkScVal = params.passkeyPubKeyHex
      ? xdr.ScVal.scvBytes(Buffer.from(params.passkeyPubKeyHex, 'hex'))
      : xdr.ScVal.scvVoid();

    const res = await this.invokeSponsored('maintainer', 'create_bounty', [
      Address.fromString(manifest.accounts.maintainer.publicKey).toScVal(),
      Address.fromString(tokenAddr).toScVal(),
      nativeToScVal(params.amountStroops, { type: 'i128' }),
      nativeToScVal(params.repoRef, { type: 'string' }),
      xdr.ScVal.scvBytes(params.criteriaHashBuf),
      nativeToScVal(BigInt(params.submissionWindowSecs), { type: 'u64' }),
      nativeToScVal(BigInt(params.reviewWindowSecs), { type: 'u64' }),
      nativeToScVal(BigInt(params.challengeWindowSecs), { type: 'u64' }),
      nativeToScVal(BigInt(params.disputeWindowSecs), { type: 'u64' }),
      xdr.ScVal.scvVoid(), // default_arbiter (Carol)
      pkScVal,
    ]);
    return { ...res, bountyId: Number(res.value) };
  }

  async rotatePasskey(bountyId: number, passkeyPubKeyHex: string) {
    return this.invokeSponsored('maintainer', 'rotate_passkey', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
      xdr.ScVal.scvBytes(Buffer.from(passkeyPubKeyHex, 'hex')),
    ]);
  }

  async submitWork(bountyId: number, prRef: string, commitSha: string) {
    const contributorPub = this.manifest!.accounts.contributor.publicKey;
    return this.invokeSponsored('contributor', 'submit_work', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
      Address.fromString(contributorPub).toScVal(),
      nativeToScVal(prRef, { type: 'string' }),
      nativeToScVal(commitSha, { type: 'string' }),
    ]);
  }

  async recordVerdict(params: {
    bountyId: number;
    expectedSubmissionCount: number;
    expectedCommitSha: string;
    passed: boolean;
    score: number;
    reportSha256Buf: Buffer;
    reportRef: string;
    prDedupBuf: Buffer;
    commitDedupBuf: Buffer;
  }) {
    return this.invokeDirect('verifier', 'record_verdict', [
      nativeToScVal(BigInt(params.bountyId), { type: 'u64' }),
      nativeToScVal(params.expectedSubmissionCount, { type: 'u32' }),
      nativeToScVal(params.expectedCommitSha, { type: 'string' }),
      nativeToScVal(params.passed, { type: 'bool' }),
      nativeToScVal(params.score, { type: 'u32' }),
      xdr.ScVal.scvBytes(params.reportSha256Buf),
      nativeToScVal(params.reportRef, { type: 'string' }),
      xdr.ScVal.scvBytes(params.prDedupBuf),
      xdr.ScVal.scvBytes(params.commitDedupBuf),
    ]);
  }

  async getDisputeChallenge(bountyId: number, reasonHashBuf: Buffer): Promise<Buffer> {
    const raw = await this.readView('get_dispute_challenge', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
      xdr.ScVal.scvBytes(reasonHashBuf),
    ]);
    return Buffer.from(raw as Uint8Array);
  }

  async signWithDefaultAlicePasskey(challengeBytes: Buffer): Promise<WebAuthnAssertionInput> {
    if (!this.keys?.alicePasskey?.privateKeyJwk) {
      throw new Error('Default Alice Passkey not configured in .stellar-local/keys.json');
    }
    const privateKey = await crypto.webcrypto.subtle.importKey(
      'jwk',
      this.keys.alicePasskey.privateKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );
    const challengeB64Url = challengeBytes
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const clientDataJson = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: challengeB64Url,
        origin: 'http://localhost:5174',
        crossOrigin: false,
      }),
      'utf8'
    );
    const authData = Buffer.alloc(37);
    crypto.createHash('sha256').update('localhost').digest().copy(authData, 0);
    authData[32] = 0x05;

    const clientHash = crypto.createHash('sha256').update(clientDataJson).digest();
    const signedPayload = Buffer.concat([authData, clientHash]);
    const rawSig = Buffer.from(
      await crypto.webcrypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        signedPayload
      )
    );
    let sBig = BigInt('0x' + rawSig.subarray(32, 64).toString('hex'));
    if (sBig > P256_N >> 1n) sBig = P256_N - sBig;
    const sig64 = Buffer.concat([
      rawSig.subarray(0, 32),
      Buffer.from(sBig.toString(16).padStart(64, '0'), 'hex'),
    ]);

    return {
      authenticatorDataHex: authData.toString('hex'),
      clientDataJsonHex: clientDataJson.toString('hex'),
      signatureHex: sig64.toString('hex'),
    };
  }

  async disputeBounty(
    bountyId: number,
    reasonHashBuf: Buffer,
    assertion?: WebAuthnAssertionInput | null
  ) {
    if (assertion) {
      const assertionScVal = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('authenticator_data'),
          val: xdr.ScVal.scvBytes(Buffer.from(assertion.authenticatorDataHex, 'hex')),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('client_data_json'),
          val: xdr.ScVal.scvBytes(Buffer.from(assertion.clientDataJsonHex, 'hex')),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('signature'),
          val: xdr.ScVal.scvBytes(Buffer.from(assertion.signatureHex, 'hex')),
        }),
      ]);

      const res = await this.invokeDirect('sponsor', 'dispute_bounty', [
        nativeToScVal(BigInt(bountyId), { type: 'u64' }),
        xdr.ScVal.scvBytes(reasonHashBuf),
        assertionScVal,
      ]);
      return {
        ...res,
        sponsoredBy: this.manifest!.accounts.sponsor.publicKey,
        viaPasskey: true,
      };
    }

    const res = await this.invokeSponsored('maintainer', 'dispute_bounty', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
      xdr.ScVal.scvBytes(reasonHashBuf),
      xdr.ScVal.scvVoid(),
    ]);
    return { ...res, viaPasskey: false };
  }

  async resolveDispute(bountyId: number, releaseToContributor: boolean, resolutionHashBuf: Buffer) {
    return this.invokeSponsored('arbiter', 'resolve_dispute', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
      nativeToScVal(releaseToContributor, { type: 'bool' }),
      xdr.ScVal.scvBytes(resolutionHashBuf),
    ]);
  }

  async finalizeRelease(bountyId: number) {
    const res = await this.invokeDirect('sponsor', 'finalize_release', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
    ]);
    return { ...res, sponsoredBy: this.manifest!.accounts.sponsor.publicKey };
  }

  async claimTimeoutRefund(bountyId: number) {
    const res = await this.invokeDirect('sponsor', 'claim_timeout_refund', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
    ]);
    return { ...res, sponsoredBy: this.manifest!.accounts.sponsor.publicKey };
  }

  async cancelBounty(bountyId: number) {
    return this.invokeSponsored('maintainer', 'cancel_bounty', [
      nativeToScVal(BigInt(bountyId), { type: 'u64' }),
    ]);
  }

  /**
   * Cursor-based incremental Soroban RPC event indexer.
   * Paginates via `cursor`, deduplicates by event ID, detects retention gaps, and persists to disk.
   */
  async syncContractEvents(store: LocalStore, maxPages = 5): Promise<{
    events: PersistedEventItem[];
    lastSyncedLedger: number | undefined;
    lastSyncedAt: string | undefined;
    retentionGapDetected: boolean;
  }> {
    if (!this.manifest) {
      return {
        events: [],
        lastSyncedLedger: undefined,
        lastSyncedAt: undefined,
        retentionGapDetected: false,
      };
    }

    const prevState = store.getEventState();
    let latestSeq: number | undefined;
    try {
      const latest = await this.server.getLatestLedger();
      latestSeq = latest.sequence;
    } catch {
      return {
        events: prevState.events,
        lastSyncedLedger: prevState.lastSyncedLedger,
        lastSyncedAt: prevState.lastSyncedAt,
        retentionGapDetected: prevState.retentionGapDetected,
      };
    }

    let cursor = prevState.cursor;
    let retentionGapDetected = prevState.retentionGapDetected;
    const collected: PersistedEventItem[] = [];
    const safeStartLedger = Math.max(this.manifest.deployedLedger || latestSeq - 2000, latestSeq - 10_000);

    for (let page = 0; page < maxPages; page++) {
      let resp;
      try {
        resp = await this.server.getEvents(
          cursor
            ? {
                cursor,
                filters: [{ type: 'contract', contractIds: [this.manifest.contractId] }],
                limit: 100,
              }
            : {
                startLedger: safeStartLedger,
                filters: [{ type: 'contract', contractIds: [this.manifest.contractId] }],
                limit: 100,
              }
        );
      } catch (err) {
        // If stored cursor aged past Soroban RPC's retention window, fall back to safeStartLedger & mark gap!
        if (cursor) {
          cursor = undefined;
          retentionGapDetected = true;
          continue;
        }
        throw err;
      }

      const rawEvents = resp.events || [];
      for (const ev of rawEvents) {
        const topics = (ev.topic || []).map((t) => scValToNative(t));
        const eventType = String(topics[0] ?? 'contract_event');
        const bountyId = topics.length > 1 && topics[1] !== undefined ? Number(topics[1]) : null;
        let data: Record<string, unknown> = {};
        try {
          const decoded = scValToNative(ev.value);
          data =
            decoded && typeof decoded === 'object' && !Array.isArray(decoded)
              ? (toJsonSafe(decoded) as Record<string, unknown>)
              : { value: toJsonSafe(decoded) };
        } catch {
          data = {};
        }

        collected.push({
          id: ev.id,
          type: eventType,
          bountyId: Number.isNaN(bountyId) ? null : bountyId,
          txHash: ev.txHash,
          ledger: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt,
          explorerUrl: explorerTxUrl(ev.txHash),
          data,
        });
      }

      const prevCursor = cursor;
      if (resp.cursor) {
        cursor = resp.cursor;
      }
      // Soroban RPC scans bounded ledger chunks per call and returns `events: []` with an
      // advanced `cursor` across idle gaps (>10,000 ledgers). Keep paging until the cursor stops advancing!
      const cursorAdvanced = Boolean(resp.cursor && resp.cursor !== prevCursor);
      if (!cursorAdvanced || (rawEvents.length > 0 && rawEvents.length < 100 && !cursorAdvanced)) {
        break;
      }
      if (rawEvents.length > 0 && rawEvents.length < 100) {
        // One more probe only if we haven't reached latestLedger yet (latest event well behind latestSeq)
        const maxEventLedger = rawEvents[rawEvents.length - 1]?.ledger ?? latestSeq;
        if (latestSeq - maxEventLedger < 5000) break;
      }
    }

    const merged = store.mergeEvents(collected, {
      cursor,
      lastSyncedLedger: latestSeq,
      retentionGapDetected,
    });
    const updatedState = store.getEventState();
    return {
      events: merged,
      lastSyncedLedger: updatedState.lastSyncedLedger,
      lastSyncedAt: updatedState.lastSyncedAt,
      retentionGapDetected: updatedState.retentionGapDetected,
    };
  }
}
