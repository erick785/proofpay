import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');

dotenv.config({ path: path.join(REPO_ROOT, '.env') });

export interface TokenConfig {
  symbol: 'XLM' | 'USDC';
  name: string;
  decimals: number;
  contractId: string;
  explorerUrl: string;
  issuer?: string;
}

export interface DeploymentManifest {
  contractVersion?: string;
  network: string;
  rpcUrl: string;
  networkPassphrase: string;
  deployedAt: string;
  deployedLedger: number;
  contractId: string;
  contractExplorerUrl: string;
  wasmSha256: string;
  ttl?: {
    checkedAtLedger: number;
    instanceLiveUntilLedger: number | null;
    wasmLiveUntilLedger: number | null;
    estimatedDaysRemaining: number | null;
  } | null;
  tokens: Record<'XLM' | 'USDC', TokenConfig>;
  accounts: {
    admin: { publicKey: string; explorerUrl: string };
    maintainer: {
      name: string;
      publicKey: string;
      explorerUrl: string;
      defaultPasskeyPubKeyHex?: string;
      defaultPasskeyFingerprint?: string;
    };
    contributor: { name: string; publicKey: string; explorerUrl: string };
    verifier: { name: string; publicKey: string; explorerUrl: string };
    arbiter: { name: string; publicKey: string; explorerUrl: string };
    sponsor: { name: string; publicKey: string; explorerUrl: string };
  };
  verifiedTransactions: Record<string, { txHash: string; ledger: number; explorerUrl: string; wasmHash?: string }>;
  stellarRegistry: {
    rootRegistryContractId: string;
    targetRegistryContractId: string;
    channel: string;
    channelDisclosure?: string;
    packageName: string;
    contractAlias?: string;
    version: string;
    verifiedContractId: string;
    verifiedWasmHash: string;
    publishHashTx: { txHash: string; ledger: number; explorerUrl: string } | null;
    registerContractTx: { txHash: string; ledger: number; explorerUrl: string } | null;
  } | null;
}

export interface LocalKeys {
  adminSecret: string;
  maintainerSecret: string;
  contributorSecret: string;
  verifierSecret: string;
  arbiterSecret: string;
  sponsorSecret: string;
  usdcIssuerSecret?: string;
  alicePasskey?: {
    publicKeyHex: string;
    privateKeyJwk: JsonWebKey;
    credentialIdHex: string;
    fingerprint: string;
  };
}

export const HOST = process.env.HOST || '127.0.0.1';
export const PORT = Number(process.env.PORT || 8788);
export const ALLOWED_ORIGINS = (
  process.env.CORS_ORIGIN ||
  'http://localhost:5174,http://127.0.0.1:5174,http://localhost:4173,http://127.0.0.1:4173'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const MAX_DEMO_BOUNTY_AMOUNT = Number(process.env.MAX_DEMO_BOUNTY_AMOUNT || 5000);
export const RPC_URL = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
export const NETWORK_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015';
export const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

export const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
export const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
export const MODEL_NAME = process.env.MODEL_NAME || 'gpt-4o-mini';

const rawMode = (process.env.VERIFIER_MODE || 'auto').toLowerCase();
export const VERIFIER_ENGINE: 'live_llm' | 'deterministic' =
  rawMode === 'deterministic'
    ? 'deterministic'
    : rawMode === 'live'
      ? 'live_llm'
      : OPENAI_API_KEY
        ? 'live_llm'
        : 'deterministic';

export const LIVE_LLM_MISCONFIGURED = rawMode === 'live' && !OPENAI_API_KEY;

export function loadManifest(): DeploymentManifest | null {
  const p = path.join(REPO_ROOT, 'deployments/testnet.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')) as DeploymentManifest;
}

export function loadLocalKeys(): LocalKeys | null {
  const p = path.join(REPO_ROOT, '.stellar-local/keys.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')) as LocalKeys;
}
