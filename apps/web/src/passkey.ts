import type { WebAuthnAssertionPayload } from './types';

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

/**
 * Active browser-held P-256 Passkey.
 * Security invariant: private keys are NEVER exported or stored in localStorage.
 * - `webauthn_browser`: hardware/platform WebAuthn key managed by the OS/browser authenticator.
 * - `webcrypto_demo`: explicit opt-in non-extractable in-memory WebCrypto ECDSA P-256 key (ephemeral session only).
 */
export interface ActiveBrowserPasskey {
  mode: 'webauthn_browser' | 'webcrypto_demo';
  label: string;
  publicKeyHex: string;
  fingerprint: string;
  credentialIdB64Url?: string;
  privateKeyHandle?: CryptoKey; // non-extractable in-memory handle ONLY
  createdAt: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
  return new Uint8Array(digest);
}

function normalizeLowS(sig64: Uint8Array): Uint8Array {
  const r = sig64.slice(0, 32);
  const s = sig64.slice(32, 64);
  let sBig = BigInt('0x' + bytesToHex(s));
  if (sBig > P256_N >> 1n) {
    sBig = P256_N - sBig;
  }
  const sNorm = hexToBytes(sBig.toString(16).padStart(64, '0'));
  const out = new Uint8Array(64);
  out.set(r, 0);
  out.set(sNorm, 32);
  return out;
}

function derToRaw64(der: Uint8Array): Uint8Array {
  let offset = 2;
  if (der[1] & 0x80) offset += der[1] & 0x7f;
  if (der[offset] !== 0x02) throw new Error('Invalid DER signature (missing R)');
  const rLen = der[offset + 1];
  const rBytes = der.slice(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;
  if (der[offset] !== 0x02) throw new Error('Invalid DER signature (missing S)');
  const sLen = der[offset + 1];
  const sBytes = der.slice(offset + 2, offset + 2 + sLen);

  const raw = new Uint8Array(64);
  const rTrim = rBytes.length > 32 ? rBytes.slice(rBytes.length - 32) : rBytes;
  const sTrim = sBytes.length > 32 ? sBytes.slice(sBytes.length - 32) : sBytes;
  raw.set(rTrim, 32 - rTrim.length);
  raw.set(sTrim, 64 - sTrim.length);
  return normalizeLowS(raw);
}

/**
 * Registers a real platform/hardware WebAuthn ES256 Passkey.
 * Throws cleanly if user cancels or no authenticator is available (NEVER silently falls back!).
 */
export async function registerRealWebAuthnPasskey(): Promise<ActiveBrowserPasskey> {
  if (
    typeof window === 'undefined' ||
    !window.PublicKeyCredential ||
    !navigator.credentials ||
    typeof navigator.credentials.create !== 'function'
  ) {
    throw new Error('Browser WebAuthn API is unavailable in this environment.');
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'ProofPay Stellar Escrow', id: window.location.hostname || 'localhost' },
      user: {
        id: userId,
        name: 'alice@proofpay.dev',
        displayName: 'Alice (Maintainer)',
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256 (P-256)
      authenticatorSelection: { userVerification: 'preferred' },
      timeout: 30_000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) {
    throw new Error('WebAuthn registration cancelled by user.');
  }

  const resp = cred.response as AuthenticatorAttestationResponse;
  const spki = resp.getPublicKey?.();
  if (!spki) {
    throw new Error('Authenticator did not expose SPKI public key bytes.');
  }
  const spkiBytes = new Uint8Array(spki);
  const rawPub = spkiBytes.slice(spkiBytes.length - 65);
  if (rawPub[0] !== 0x04) {
    throw new Error('Unsupported public key format (expected uncompressed 65-byte P-256 key).');
  }
  const fp = bytesToHex(await sha256(rawPub)).slice(0, 16);

  return {
    mode: 'webauthn_browser',
    label: `WebAuthn ${fp.slice(0, 6)}`,
    publicKeyHex: bytesToHex(rawPub),
    fingerprint: fp,
    credentialIdB64Url: toBase64Url(new Uint8Array(cred.rawId)),
    createdAt: new Date().toISOString(),
  };
}

/**
 * Explicit opt-in Demo P-256 Key using non-extractable WebCrypto held strictly in RAM
 * (private key NEVER written to localStorage). Produces genuine secp256r1 signatures verified on-chain.
 */
export async function createInMemoryDemoP256Passkey(): Promise<ActiveBrowserPasskey> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, // NON-EXTRACTABLE private key!
    ['sign', 'verify']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  const fp = bytesToHex(await sha256(rawPub)).slice(0, 16);

  return {
    mode: 'webcrypto_demo',
    label: `Demo P-256 ${fp.slice(0, 6)} (RAM)`,
    publicKeyHex: bytesToHex(rawPub),
    fingerprint: fp,
    privateKeyHandle: keyPair.privateKey,
    createdAt: new Date().toISOString(),
  };
}

export async function signChallengeWithPasskey(
  passkey: ActiveBrowserPasskey,
  challengeHex: string
): Promise<WebAuthnAssertionPayload> {
  const challengeBytes = hexToBytes(challengeHex);

  if (passkey.mode === 'webauthn_browser' && passkey.credentialIdB64Url) {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: challengeBytes.buffer as ArrayBuffer,
        allowCredentials: [
          {
            type: 'public-key',
            id: fromBase64Url(passkey.credentialIdB64Url).buffer as ArrayBuffer,
          },
        ],
        userVerification: 'preferred',
        timeout: 30_000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      throw new Error('WebAuthn signing cancelled by user.');
    }

    const resp = assertion.response as AuthenticatorAssertionResponse;
    const authData = new Uint8Array(resp.authenticatorData);
    const clientDataJson = new Uint8Array(resp.clientDataJSON);
    const sig64 = derToRaw64(new Uint8Array(resp.signature));
    return {
      authenticatorDataHex: bytesToHex(authData),
      clientDataJsonHex: bytesToHex(clientDataJson),
      signatureHex: bytesToHex(sig64),
    };
  }

  if (!passkey.privateKeyHandle) {
    throw new Error('In-memory P-256 key handle is unavailable. Re-create Demo P-256 key.');
  }

  const challengeB64Url = toBase64Url(challengeBytes);
  const clientDataStr = JSON.stringify({
    type: 'webauthn.get',
    challenge: challengeB64Url,
    origin: window.location.origin,
    crossOrigin: false,
  });
  const clientDataJson = new TextEncoder().encode(clientDataStr);
  const rpHash = await sha256(new TextEncoder().encode(window.location.hostname || 'localhost'));
  const authData = new Uint8Array(37);
  authData.set(rpHash, 0);
  authData[32] = 0x05; // UP | UV

  const clientHash = await sha256(clientDataJson);
  const signedPayload = new Uint8Array(authData.length + clientHash.length);
  signedPayload.set(authData, 0);
  signedPayload.set(clientHash, authData.length);

  const rawSig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      passkey.privateKeyHandle,
      signedPayload
    )
  );
  const sig64 = normalizeLowS(rawSig);

  return {
    authenticatorDataHex: bytesToHex(authData),
    clientDataJsonHex: bytesToHex(clientDataJson),
    signatureHex: bytesToHex(sig64),
  };
}
