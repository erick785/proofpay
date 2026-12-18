#!/usr/bin/env node
/**
 * Builds/uploads ProofPayEscrow WASM, deploys atomically via Soroban `__constructor`
 * (admin, verifier, default_arbiter, allowed_tokens), funds Testnet accounts idempotently,
 * extends WASM + instance TTL well past Dec 29, and records exact TTL & verified TXs in
 * `deployments/testnet.json` (public keys only; secrets stay in `.stellar-local/keys.json`).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  Address,
  Asset,
  Keypair,
  Operation,
  hash,
  xdr,
} from '@stellar/stellar-sdk';
import { extendContractTtl } from './extend-ttl.mjs';
import {
  NETWORK_PASSPHRASE,
  RPC_URL,
  createServer,
  explorerAccountUrl,
  explorerContractUrl,
  explorerTxUrl,
  fundWithFriendbot,
  generateP256Passkey,
  readView,
  setupClassicAssetSac,
  submitOp,
} from './lib/stellar-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const wasmPath = path.join(repoRoot, 'target/wasm32v1-none/release/proofpay_escrow.wasm');
const localDir = path.join(repoRoot, '.stellar-local');
const keysPath = path.join(localDir, 'keys.json');
const manifestPath = path.join(repoRoot, 'deployments/testnet.json');

const server = createServer();

async function loadOrCreateKeys() {
  fs.mkdirSync(localDir, { recursive: true });
  if (fs.existsSync(keysPath)) {
    return JSON.parse(fs.readFileSync(keysPath, 'utf8'));
  }

  const admin = Keypair.random();
  const maintainer = Keypair.random();
  const contributor = Keypair.random();
  const verifier = Keypair.random();
  const arbiter = Keypair.random();
  const sponsor = Keypair.random();
  const usdcIssuer = Keypair.random();
  const alicePasskey = await generateP256Passkey();

  const keys = {
    adminSecret: admin.secret(),
    maintainerSecret: maintainer.secret(),
    contributorSecret: contributor.secret(),
    verifierSecret: verifier.secret(),
    arbiterSecret: arbiter.secret(),
    sponsorSecret: sponsor.secret(),
    usdcIssuerSecret: usdcIssuer.secret(),
    alicePasskey: {
      publicKeyHex: alicePasskey.publicKeyHex,
      privateKeyJwk: alicePasskey.privateKeyJwk,
      credentialIdHex: alicePasskey.credentialIdHex,
      fingerprint: alicePasskey.fingerprint,
    },
  };
  fs.writeFileSync(keysPath, JSON.stringify(keys, null, 2));
  return keys;
}

async function main() {
  const forceUploadWasm = process.argv.includes('--upload-wasm');
  const hasLocalWasm = fs.existsSync(wasmPath);

  const existingManifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : null;

  if (!hasLocalWasm && (forceUploadWasm || !existingManifest?.wasmSha256)) {
    throw new Error(
      `Missing WASM at ${wasmPath}. Run \`npm run build:contracts\` first (or provide an existing deployments/testnet.json with wasmSha256 to reuse the live Testnet WASM).`
    );
  }

  const keys = await loadOrCreateKeys();
  const admin = Keypair.fromSecret(keys.adminSecret);
  const maintainer = Keypair.fromSecret(keys.maintainerSecret);
  const contributor = Keypair.fromSecret(keys.contributorSecret);
  const verifier = Keypair.fromSecret(keys.verifierSecret);
  const arbiter = Keypair.fromSecret(keys.arbiterSecret);
  const sponsor = Keypair.fromSecret(keys.sponsorSecret);
  const usdcIssuer = Keypair.fromSecret(keys.usdcIssuerSecret);

  console.log('1) Ensuring Stellar Testnet accounts are funded via Friendbot...');
  for (const [label, kp] of [
    ['admin', admin],
    ['maintainer (Alice)', maintainer],
    ['contributor (Bob)', contributor],
    ['verifier (AI Oracle)', verifier],
    ['arbiter (Carol)', arbiter],
    ['sponsor (Fee Relayer)', sponsor],
    ['usdcIssuer', usdcIssuer],
  ]) {
    await fundWithFriendbot(kp.publicKey());
    console.log(`   - ${label}: ${kp.publicKey()}`);
  }

  console.log('2) Verifying Testnet XLM SAC & self-issued Testnet USDC SAC (idempotent)...');
  const xlmSac = Asset.native().contractId(NETWORK_PASSPHRASE);
  const usdcAsset = new Asset('USDC', usdcIssuer.publicKey());
  const expectedUsdcSac = usdcAsset.contractId(NETWORK_PASSPHRASE);

  let usdcBalance = 0n;
  try {
    const rawBal = await readView(
      server,
      expectedUsdcSac,
      admin.publicKey(),
      'balance',
      [Address.fromString(maintainer.publicKey()).toScVal()]
    );
    usdcBalance = BigInt(String(rawBal ?? 0));
  } catch {
    usdcBalance = 0n;
  }

  let usdcSac = expectedUsdcSac;
  if (usdcBalance < 1_000_000_000n) {
    const usdcInfo = await setupClassicAssetSac(
      server,
      usdcIssuer,
      [maintainer, contributor],
      'USDC',
      '25000'
    );
    usdcSac = usdcInfo.sacContractId;
    console.log(`   - Minted initial Testnet USDC SAC: ${usdcSac}`);
  } else {
    console.log(`   - Reusing existing Testnet USDC SAC (${usdcSac}, Alice balance > 100 USDC)`);
  }
  console.log(`   - XLM SAC:  ${xlmSac}`);
  console.log(`   - USDC SAC: ${usdcSac}`);

  let wasmHash;
  let wasmHashHex;
  let uploadTxRecord;

  if (hasLocalWasm) {
    console.log('3) Uploading ProofPayEscrow WASM to Stellar Testnet...');
    const wasmBytes = fs.readFileSync(wasmPath);
    wasmHash = hash(wasmBytes);
    wasmHashHex = Buffer.from(wasmHash).toString('hex');
    const uploadTx = await submitOp(
      server,
      admin,
      Operation.uploadContractWasm({ wasm: wasmBytes })
    );
    uploadTxRecord = {
      txHash: uploadTx.txHash,
      ledger: uploadTx.ledger,
      wasmHash: wasmHashHex,
      explorerUrl: explorerTxUrl(uploadTx.txHash),
    };
    console.log(`   - WASM SHA-256: ${wasmHashHex}`);
    console.log(`   - Upload TX:    ${uploadTx.txHash} (ledger ${uploadTx.ledger})`);
  } else {
    wasmHashHex = String(existingManifest.wasmSha256).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(wasmHashHex)) {
      throw new Error(`Invalid wasmSha256 in deployments/testnet.json: "${wasmHashHex}"`);
    }
    wasmHash = Buffer.from(wasmHashHex, 'hex');
    uploadTxRecord = existingManifest.verifiedTransactions?.wasmUpload || null;
    console.log(
      '3) Reusing live Stellar Testnet ProofPayEscrow WASM (no local target/ WASM or Rust toolchain required)...'
    );
    console.log(`   - WASM SHA-256: ${wasmHashHex}`);
  }

  console.log('4) Deploying ProofPayEscrow atomically via __constructor (roles + allowed_tokens)...');
  const salt = crypto.randomBytes(32);
  const allowedTokensScVal = xdr.ScVal.scvVec([
    Address.fromString(xlmSac).toScVal(),
    Address.fromString(usdcSac).toScVal(),
  ]);
  const createTx = await submitOp(
    server,
    admin,
    Operation.createCustomContract({
      address: new Address(admin.publicKey()),
      wasmHash,
      salt,
      constructorArgs: [
        Address.fromString(admin.publicKey()).toScVal(),
        Address.fromString(verifier.publicKey()).toScVal(),
        Address.fromString(arbiter.publicKey()).toScVal(),
        allowedTokensScVal,
      ],
    })
  );
  const contractId = String(createTx.value);
  console.log(`   - Contract ID:  ${contractId}`);
  console.log(`   - Deploy TX:    ${createTx.txHash} (ledger ${createTx.ledger})`);

  console.log('5) Verifying atomic __constructor config on-chain...');
  const cfg = await readView(server, contractId, admin.publicKey(), 'get_config');
  if (
    Number(cfg.version) !== 2 ||
    String(cfg.admin) !== admin.publicKey() ||
    String(cfg.verifier) !== verifier.publicKey() ||
    String(cfg.default_arbiter) !== arbiter.publicKey() ||
    !Array.isArray(cfg.allowed_tokens) ||
    cfg.allowed_tokens.length !== 2
  ) {
    throw new Error(`On-chain config mismatch after atomic deploy: ${JSON.stringify(cfg)}`);
  }
  console.log(
    `   - Verified v${cfg.version}: admin=${String(cfg.admin).slice(0, 8)}… verifier=${String(cfg.verifier).slice(0, 8)}… arbiter=${String(cfg.default_arbiter).slice(0, 8)}… tokens=${cfg.allowed_tokens.length}`
  );

  console.log('6) Extending WASM & contract instance TTL to ~535,000 ledgers (~31 days)...');
  const ttlRes = await extendContractTtl(contractId, wasmHashHex, admin, 535000);
  const bumpTx = { txHash: ttlRes.txHash, ledger: ttlRes.ledger };
  const ttlInfo = ttlRes.ttl;
  console.log(`   - extendFootprintTtl TX: ${ttlRes.txHash} (ledger ${ttlRes.ledger})`);
  console.log(
    `   - Live TTL verified at ledger #${ttlInfo.checkedAtLedger}: instance=${ttlInfo.instanceLiveUntilLedger}, wasm=${ttlInfo.wasmLiveUntilLedger} (~${ttlInfo.estimatedDaysRemaining} days)`
  );

  const manifest = {
    contractVersion: '1.0.0',
    network: 'testnet',
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    deployedAt: new Date().toISOString(),
    deployedLedger: createTx.ledger,
    contractId,
    contractExplorerUrl: explorerContractUrl(contractId),
    wasmSha256: wasmHashHex,
    ttl: ttlInfo,
    tokens: {
      XLM: {
        symbol: 'XLM',
        name: 'Stellar Lumens (Testnet Native SAC)',
        decimals: 7,
        contractId: xlmSac,
        explorerUrl: explorerContractUrl(xlmSac),
      },
      USDC: {
        symbol: 'USDC',
        name: 'USDC (Self-Issued Testnet SAC)',
        decimals: 7,
        issuer: usdcIssuer.publicKey(),
        contractId: usdcSac,
        explorerUrl: explorerContractUrl(usdcSac),
      },
    },
    accounts: {
      admin: { publicKey: admin.publicKey(), explorerUrl: explorerAccountUrl(admin.publicKey()) },
      maintainer: {
        name: 'Alice (Maintainer)',
        publicKey: maintainer.publicKey(),
        explorerUrl: explorerAccountUrl(maintainer.publicKey()),
        defaultPasskeyPubKeyHex: keys.alicePasskey.publicKeyHex,
        defaultPasskeyFingerprint: keys.alicePasskey.fingerprint,
      },
      contributor: {
        name: 'Bob (Contributor)',
        publicKey: contributor.publicKey(),
        explorerUrl: explorerAccountUrl(contributor.publicKey()),
      },
      verifier: {
        name: 'ProofPay AI Verifier',
        publicKey: verifier.publicKey(),
        explorerUrl: explorerAccountUrl(verifier.publicKey()),
      },
      arbiter: {
        name: 'Carol (Arbiter)',
        publicKey: arbiter.publicKey(),
        explorerUrl: explorerAccountUrl(arbiter.publicKey()),
      },
      sponsor: {
        name: 'ProofPay Fee Sponsor',
        publicKey: sponsor.publicKey(),
        explorerUrl: explorerAccountUrl(sponsor.publicKey()),
      },
    },
    verifiedTransactions: {
      ...(uploadTxRecord ? { wasmUpload: uploadTxRecord } : {}),
      contractDeployAtomic: {
        txHash: createTx.txHash,
        ledger: createTx.ledger,
        explorerUrl: explorerTxUrl(createTx.txHash),
      },
      ttlExtend: {
        txHash: bumpTx.txHash,
        ledger: bumpTx.ledger,
        explorerUrl: explorerTxUrl(bumpTx.txHash),
      },
    },
    stellarRegistry: null,
  };

  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`\nSaved deployment manifest to ${manifestPath}`);
}

main().catch((err) => {
  console.error('\nDeployment failed:', err);
  process.exit(1);
});
