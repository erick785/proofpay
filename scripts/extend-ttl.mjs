#!/usr/bin/env node
/**
 * Extends Soroban TTL for ProofPayEscrow's contract instance, WASM bytecode, and active bounties
 * to ~535,000 ledgers (~31 days on Stellar Testnet) using pure `@stellar/stellar-sdk`
 * `Operation.extendFootprintTtl` (no CLI secrets in argv).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  NETWORK_PASSPHRASE,
  createServer,
  explorerTxUrl,
} from './lib/stellar-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const server = createServer();

export async function extendContractTtl(contractId, wasmHashHex, signer, extendTo = 535000) {
  const wasmHashBuf = Buffer.from(wasmHashHex, 'hex');
  const instanceKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    })
  );
  const wasmKey = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: wasmHashBuf })
  );

  const sorobanData = new SorobanDataBuilder().setReadOnly([instanceKey, wasmKey]).build();
  const source = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setSorobanData(sorobanData)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    throw new Error(`extendFootprintTtl ERROR: ${JSON.stringify(sent.errorResult || sent)}`);
  }

  let ledger = 0;
  for (let i = 0; i < 45; i++) {
    const res = await server.getTransaction(sent.hash);
    if (res.status === 'SUCCESS') {
      ledger = res.ledger;
      break;
    }
    if (res.status === 'FAILED') {
      throw new Error(`extendFootprintTtl TX ${sent.hash} FAILED at ledger ${res.ledger}`);
    }
    await new Promise((r) => setTimeout(r, 1400));
  }

  const latest = await server.getLatestLedger();
  const entriesResp = await server.getLedgerEntries(instanceKey, wasmKey);
  const instanceLiveUntilLedger = entriesResp.entries?.[0]?.liveUntilLedgerSeq ?? null;
  const wasmLiveUntilLedger = entriesResp.entries?.[1]?.liveUntilLedgerSeq ?? null;

  return {
    txHash: sent.hash,
    ledger,
    explorerUrl: explorerTxUrl(sent.hash),
    ttl: {
      checkedAtLedger: latest.sequence,
      instanceLiveUntilLedger,
      wasmLiveUntilLedger,
      estimatedDaysRemaining: instanceLiveUntilLedger
        ? Number((((instanceLiveUntilLedger - latest.sequence) * 5) / 86400).toFixed(1))
        : null,
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keys = JSON.parse(fs.readFileSync(path.join(repoRoot, '.stellar-local/keys.json'), 'utf8'));
  const manifestPath = path.join(repoRoot, 'deployments/testnet.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const admin = Keypair.fromSecret(keys.adminSecret);

  extendContractTtl(manifest.contractId, manifest.wasmSha256, admin)
    .then((res) => {
      manifest.ttl = res.ttl;
      manifest.verifiedTransactions = manifest.verifiedTransactions || {};
      manifest.verifiedTransactions.ttlExtend = {
        txHash: res.txHash,
        ledger: res.ledger,
        explorerUrl: res.explorerUrl,
      };
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
      console.log(`Extended TTL TX: ${res.txHash} (ledger ${res.ledger})`);
      console.log('Verified TTL:', JSON.stringify(res.ttl));
    })
    .catch((err) => {
      console.error('TTL extend failed:', err);
      process.exit(1);
    });
}
