#!/usr/bin/env node
/**
 * Publishes the ProofPayEscrow WASM hash and registers the deployed Contract ID
 * on the Official Stellar Testnet Registry (`unverified` public publication channel).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import {
  createServer,
  explorerTxUrl,
  invokeContract,
  readView,
} from './lib/stellar-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const OFFICIAL_TESTNET_REGISTRY = 'CAAXJETKPYAATU4HVVQUTE2FFBULNFGZNEOC3MS635U5K3GZLAY2HI4M';
const server = createServer();

async function main() {
  const keys = JSON.parse(fs.readFileSync(path.join(repoRoot, '.stellar-local/keys.json'), 'utf8'));
  const manifestPath = path.join(repoRoot, 'deployments/testnet.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const admin = Keypair.fromSecret(keys.adminSecret);
  const contractId = manifest.contractId;
  const wasmHashHex = manifest.wasmSha256;
  const version = manifest.contractVersion || '0.2.0';
  const pkgName = 'proofpay_escrow';
  const contractAlias = 'proofpay_escrow_v2';

  let targetRegistry = OFFICIAL_TESTNET_REGISTRY;
  let channel = 'root';
  try {
    const unverifiedId = await readView(
      server,
      OFFICIAL_TESTNET_REGISTRY,
      admin.publicKey(),
      'fetch_contract_id',
      [nativeToScVal('unverified', { type: 'string' })]
    );
    const mgr = await readView(server, OFFICIAL_TESTNET_REGISTRY, admin.publicKey(), 'manager');
    if (mgr && unverifiedId) {
      targetRegistry = String(unverifiedId);
      channel = 'unverified';
    }
  } catch (err) {
    console.log(`Note checking registry sub-channel: ${err.message}`);
  }

  console.log(
    `Publishing ${channel}/${pkgName}@${version} & registering contract alias ${channel}/${contractAlias} on ${targetRegistry}...`
  );

  let publishTx = null;
  try {
    publishTx = await invokeContract(server, targetRegistry, admin, 'publish_hash', [
      nativeToScVal(pkgName, { type: 'string' }),
      Address.fromString(admin.publicKey()).toScVal(),
      nativeToScVal(Buffer.from(wasmHashHex, 'hex'), { type: 'bytes' }),
      nativeToScVal(version, { type: 'string' }),
    ]);
    console.log(`1) publish_hash (${pkgName}@${version}) TX: ${publishTx.txHash} (ledger ${publishTx.ledger})`);
  } catch (err) {
    console.log(`1) publish_hash note: ${err.message}`);
  }

  let registerTx = null;
  try {
    registerTx = await invokeContract(server, targetRegistry, admin, 'register_contract', [
      nativeToScVal(contractAlias, { type: 'string' }),
      Address.fromString(contractId).toScVal(),
      Address.fromString(admin.publicKey()).toScVal(),
    ]);
    console.log(`2) register_contract (${contractAlias}) TX: ${registerTx.txHash} (ledger ${registerTx.ledger})`);
  } catch (err) {
    console.log(`2) register_contract note: ${err.message}`);
  }

  const fetchedContractId = String(
    await readView(server, targetRegistry, admin.publicKey(), 'fetch_contract_id', [
      nativeToScVal(contractAlias, { type: 'string' }),
    ])
  );
  const fetchedHashHex = Buffer.from(
    await readView(server, targetRegistry, admin.publicKey(), 'fetch_hash', [
      nativeToScVal(pkgName, { type: 'string' }),
      nativeToScVal(version, { type: 'string' }),
    ])
  ).toString('hex');

  if (fetchedContractId !== contractId || fetchedHashHex !== wasmHashHex) {
    throw new Error(
      `Stellar Registry round-trip mismatch! got contract=${fetchedContractId}, hash=${fetchedHashHex}`
    );
  }

  manifest.stellarRegistry = {
    rootRegistryContractId: OFFICIAL_TESTNET_REGISTRY,
    targetRegistryContractId: targetRegistry,
    channel,
    channelDisclosure:
      'Published on the public `unverified` Stellar Testnet Registry channel (permissionless namespace; not an official SDF audit endorsement).',
    packageName: `${channel}/${pkgName}`,
    contractAlias: `${channel}/${contractAlias}`,
    version,
    verifiedContractId: fetchedContractId,
    verifiedWasmHash: fetchedHashHex,
    publishHashTx: publishTx
      ? { txHash: publishTx.txHash, ledger: publishTx.ledger, explorerUrl: explorerTxUrl(publishTx.txHash) }
      : null,
    registerContractTx: registerTx
      ? { txHash: registerTx.txHash, ledger: registerTx.ledger, explorerUrl: explorerTxUrl(registerTx.txHash) }
      : null,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(
    `Verified on-chain: ${manifest.stellarRegistry.packageName}@${version} (hash ok) & ${manifest.stellarRegistry.contractAlias} -> ${fetchedContractId}`
  );
}

main().catch((err) => {
  console.error('\nRegistry publish failed:', err);
  process.exit(1);
});
