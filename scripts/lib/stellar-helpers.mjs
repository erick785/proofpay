import crypto from 'node:crypto';
import {
  Asset,
  BASE_FEE,
  Contract,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';

export const RPC_URL = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
export const NETWORK_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015';
export const FRIENDBOT_URL = 'https://friendbot.stellar.org';

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

export function createServer() {
  return new rpc.Server(RPC_URL);
}

export function sha256(input) {
  return crypto.createHash('sha256').update(input).digest();
}

export function sha256Hex(input) {
  return sha256(input).toString('hex');
}

export function canonicalJson(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',') + '}';
}

export function explorerTxUrl(txHash) {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function explorerContractUrl(contractId) {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function explorerAccountUrl(publicKey) {
  return `https://stellar.expert/explorer/testnet/account/${publicKey}`;
}

export async function fundWithFriendbot(publicKey) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
      if (res.ok) return true;
      const text = await res.text();
      if (text.includes('createAccountAlreadyExist') || text.includes('already funded')) return true;
      if (attempt === 5) {
        throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${text}`);
      }
    } catch (err) {
      if (attempt === 5) throw err;
      console.log(`   (retry ${attempt}/5 for ${publicKey.slice(0, 8)}…: ${err.message || err})`);
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  return false;
}

export async function readView(server, contractId, sourcePub, method, args = []) {
  const source = await server.getAccount(sourcePub);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

async function pollTransaction(server, txHash) {
  for (let i = 0; i < 45; i++) {
    const res = await server.getTransaction(txHash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        txHash,
        ledger: res.ledger,
        returnValue: res.returnValue,
        value: res.returnValue ? scValToNative(res.returnValue) : undefined,
      };
    }
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`TX ${txHash} FAILED at ledger ${res.ledger}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for TX ${txHash}`);
}

export async function submitOp(server, signer, operation) {
  const source = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult || sent)}`);
  }
  return pollTransaction(server, sent.hash);
}

/**
 * Wraps a prepared user-signed Soroban transaction inside a real Stellar Fee-Bump
 * transaction paid by `sponsorSigner` ("No seed phrase, no fees").
 */
export async function submitSponsoredOp(server, userSigner, sponsorSigner, operation) {
  const source = await server.getAccount(userSigner.publicKey());
  const innerTx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const preparedInner = await server.prepareTransaction(innerTx);
  preparedInner.sign(userSigner);

  const innerFee = BigInt(preparedInner.fee);
  const feeBumpFee = (innerFee + 200_000n).toString();
  const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
    sponsorSigner,
    feeBumpFee,
    preparedInner,
    NETWORK_PASSPHRASE
  );
  feeBumpTx.sign(sponsorSigner);

  const sent = await server.sendTransaction(feeBumpTx);
  if (sent.status === 'ERROR') {
    throw new Error(`sendTransaction (FeeBump) ERROR: ${JSON.stringify(sent.errorResult || sent)}`);
  }
  const result = await pollTransaction(server, sent.hash);
  return {
    ...result,
    sponsoredBy: sponsorSigner.publicKey(),
    innerTxHash: preparedInner.hash().toString('hex'),
  };
}

export function invokeContract(server, contractId, signer, method, args = []) {
  return submitOp(server, signer, new Contract(contractId).call(method, ...args));
}

export function invokeSponsoredContract(server, contractId, userSigner, sponsorSigner, method, args = []) {
  return submitSponsoredOp(server, userSigner, sponsorSigner, new Contract(contractId).call(method, ...args));
}

export async function submitClassicOp(server, signer, operation) {
  const source = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(source, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') {
    throw new Error(`sendTransaction (classic) ERROR: ${JSON.stringify(sent.errorResult || sent)}`);
  }
  return pollTransaction(server, sent.hash);
}

export async function setupClassicAssetSac(server, issuer, holders, assetCode = 'USDC', mintAmount = '10000') {
  const asset = new Asset(assetCode, issuer.publicKey());
  const sacContractId = asset.contractId(NETWORK_PASSPHRASE);

  // Establish trustlines & mint balances for holders (classic Stellar ops)
  for (const holder of holders) {
    await submitClassicOp(
      server,
      holder,
      Operation.changeTrust({ asset, limit: '100000000' })
    );
    await submitClassicOp(
      server,
      issuer,
      Operation.payment({
        destination: holder.publicKey(),
        asset,
        amount: mintAmount,
      })
    );
  }

  // Deploy the official Stellar Asset Contract (SAC) wrapper for this classic asset (Soroban op)
  let deployTx = null;
  try {
    deployTx = await submitOp(
      server,
      issuer,
      Operation.createStellarAssetContract({ asset })
    );
  } catch (err) {
    if (!String(err.message || err).includes('already')) {
      throw err;
    }
  }

  return { assetCode, issuer: issuer.publicKey(), sacContractId, deployTx };
}

export async function generateP256Passkey() {
  const keyPair = await crypto.webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicKeyRaw = Buffer.from(
    await crypto.webcrypto.subtle.exportKey('raw', keyPair.publicKey)
  );
  const privateKeyJwk = await crypto.webcrypto.subtle.exportKey('jwk', keyPair.privateKey);
  const credentialId = crypto.randomBytes(16);
  return {
    privateKey: keyPair.privateKey,
    privateKeyJwk,
    publicKeyRaw,
    publicKeyHex: publicKeyRaw.toString('hex'),
    credentialIdHex: credentialId.toString('hex'),
    fingerprint: sha256(publicKeyRaw).toString('hex').slice(0, 16),
  };
}

export async function signP256WebAuthnChallenge(privateKey, challengeBytes) {
  const challengeB64Url = Buffer.from(challengeBytes)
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
  sha256('localhost').copy(authData, 0);
  authData[32] = 0x05; // UP | UV

  const signedPayload = Buffer.concat([authData, sha256(clientDataJson)]);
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

  return { authData, clientDataJson, sig64 };
}
