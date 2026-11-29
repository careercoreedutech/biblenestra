// APPLE IN-APP PURCHASE (StoreKit 2), server side. Used by lib/plusStore.js for BibleNestra Plus on iPhone.
//
//   verifyAppleJws(jws, { roots })  → payload of a signed JWS from Apple (a StoreKit 2 transaction or an App Store Server
//                                     Notification). Checks the ES256 signature with the leaf certificate, that each
//                                     certificate in the x5c chain is signed by the next one, and that the chain ends at
//                                     a pinned Apple Root CA (Apple Root CA - G3 / G2, by SHA-256 fingerprint). No npm
//                                     package: WebCrypto plus a small DER reader that handles certificates only.
//   fetchAppleSubscription(env, originalTransactionId)
//                                   → latest transaction + renewal info from the App Store Server API (ES256 JWT signed
//                                     with APPLE_PRIVATE_KEY). Tries production, then sandbox.
//   appleSnapshot(transaction, renewal) → the normalised subscription state that lib/plusStore.js stores.
//
// Tests inject env.__appleRootSha256 (their own test root) and env.__plusAppleVerifier (see plusStore.js); they never
// reach Apple. The pinned fingerprints must be re-checked against https://www.apple.com/certificateauthority/ during
// the App Store Connect set-up (docs/plus-store-setup.md).

export const APPLE_ROOT_SHA256 = [
  '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179', // Apple Root CA - G3 (StoreKit 2 chains)
  'c2b9b042dd57830e7d117dac55ac8ae19407d38e41d88f3215bc3a890444a050', // Apple Root CA - G2 (older chains)
];
const APPLE_HOSTS = ['https://api.storekit.itunes.apple.com', 'https://api.storekit-sandbox.itunes.apple.com'];
const enc = new TextEncoder();
const dec = new TextDecoder();

export const appleApiConfigured = (env) => !!(env && env.APPLE_ISSUER_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY);
export const appleBundleConfigured = (env) => !!(env && env.APPLE_BUNDLE_ID);
export const rootsFor = (env) => (env && Array.isArray(env.__appleRootSha256) ? env.__appleRootSha256 : APPLE_ROOT_SHA256);

// ─── encoding helpers ────────────────────────────────────────────────────────────────────────────────────────────────
const b64ToBytes = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));
const b64urlToBytes = (s) => {
  const b = String(s).replace(/-/g, '+').replace(/_/g, '/');
  return b64ToBytes(b + '='.repeat((4 - (b.length % 4)) % 4));
};
const jsonSeg = (seg) => JSON.parse(dec.decode(b64urlToBytes(seg)));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64urlOf = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (o) => b64urlOf(enc.encode(JSON.stringify(o)));

// ─── minimal DER reader (certificates only) ──────────────────────────────────────────────────────────────────────────
function tlvAt(der, off) {
  if (off + 2 > der.length) throw new Error('DER: truncated');
  const tag = der[off];
  let len = der[off + 1];
  let p = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4) throw new Error('DER: bad length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + der[p + i];
    p += n;
  }
  const end = p + len;
  if (end > der.length) throw new Error('DER: length past end');
  return { tag, start: off, contentStart: p, end, next: end };
}
function kids(der, tlv) {
  const out = [];
  for (let o = tlv.contentStart; o < tlv.end;) { const c = tlvAt(der, o); out.push(c); o = c.next; }
  return out;
}
function oidOf(der, tlv) {
  if (tlv.tag !== 0x06) throw new Error('DER: not an OID');
  const bytes = der.subarray(tlv.contentStart, tlv.end);
  const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let v = 0;
  for (let i = 1; i < bytes.length; i++) {
    v = v * 128 + (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join('.');
}
const CURVES = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384' };
const SIG_HASH = { '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384' };
const COORD_BYTES = { 'P-256': 32, 'P-384': 48 };

/** DER certificate → { tbs, spkiDer, curve, sigHash, sig }. */
export function parseCertificate(der) {
  const cert = tlvAt(der, 0);
  if (cert.tag !== 0x30) throw new Error('X509: not a certificate');
  const [tbs, sigAlg, sigBits] = kids(der, cert);
  const tbsKids = kids(der, tbs);
  const i = tbsKids[0].tag === 0xa0 ? 1 : 0; // optional [0] version
  const spki = tbsKids[i + 5]; // serial, signature, issuer, validity, subject, subjectPublicKeyInfo
  const algKids = kids(der, kids(der, spki)[0]);
  const curve = CURVES[oidOf(der, algKids[1])];
  const sigHash = SIG_HASH[oidOf(der, kids(der, sigAlg)[0])];
  if (!curve || !sigHash) throw new Error('X509: only ECDSA P-256 / P-384 certificates are supported');
  return {
    tbs: der.subarray(tbs.start, tbs.end),
    spkiDer: der.subarray(spki.start, spki.end),
    curve,
    sigHash,
    sig: der.subarray(sigBits.contentStart + 1, sigBits.end), // skip the BIT STRING "unused bits" byte
  };
}

/** DER ECDSA signature (SEQUENCE of two INTEGERs) → raw r || s, the form WebCrypto expects. */
function derSigToRaw(sig, curve) {
  const n = COORD_BYTES[curve];
  const [r, s] = kids(sig, tlvAt(sig, 0));
  const fit = (t) => {
    let b = sig.subarray(t.contentStart, t.end);
    while (b.length > n && b[0] === 0) b = b.subarray(1);
    if (b.length > n) throw new Error('ECDSA: integer too long');
    const out = new Uint8Array(n);
    out.set(b, n - b.length);
    return out;
  };
  const raw = new Uint8Array(2 * n);
  raw.set(fit(r), 0);
  raw.set(fit(s), n);
  return raw;
}

async function importEcVerify(spkiDer, curve) {
  return crypto.subtle.importKey('spki', spkiDer, { name: 'ECDSA', namedCurve: curve }, false, ['verify']);
}

/** True when `cert` is signed by the key of `issuer`. */
export async function certSignedBy(cert, issuer) {
  const key = await importEcVerify(issuer.spkiDer, issuer.curve);
  return crypto.subtle.verify({ name: 'ECDSA', hash: { name: cert.sigHash } }, key, derSigToRaw(cert.sig, issuer.curve), cert.tbs);
}

/** x5c (standard base64 DER, leaf first, pinned root last) → the parsed leaf. Throws when the chain does not hold. */
export async function verifyX5cChain(x5c, { roots = APPLE_ROOT_SHA256 } = {}) {
  if (!Array.isArray(x5c) || x5c.length < 2) throw new Error('x5c: chain too short');
  const ders = x5c.map((c) => b64ToBytes(c));
  const certs = ders.map((d) => parseCertificate(d));
  for (let i = 0; i < certs.length - 1; i++) {
    if (!(await certSignedBy(certs[i], certs[i + 1]))) throw new Error('x5c: a certificate is not signed by the next one');
  }
  const rootFp = hex(await crypto.subtle.digest('SHA-256', ders[ders.length - 1]));
  if (!roots.includes(rootFp)) throw new Error('x5c: the chain does not end at a pinned Apple root');
  return certs[0];
}

/** Verifies a compact JWS signed by Apple. → the decoded payload. Throws on any mismatch. */
export async function verifyAppleJws(jws, { roots = APPLE_ROOT_SHA256 } = {}) {
  const parts = String(jws || '').split('.');
  if (parts.length !== 3) throw new Error('JWS: expected three parts');
  const header = jsonSeg(parts[0]);
  if (header.alg !== 'ES256') throw new Error('JWS: alg must be ES256');
  const leaf = await verifyX5cChain(header.x5c, { roots });
  if (leaf.curve !== 'P-256') throw new Error('JWS: leaf key must be P-256');
  const key = await importEcVerify(leaf.spkiDer, 'P-256');
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: { name: 'SHA-256' } }, key, b64urlToBytes(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error('JWS: signature does not match');
  return jsonSeg(parts[1]);
}

// ─── App Store Server API ────────────────────────────────────────────────────────────────────────────────────────────
function pkcs8Der(pem) {
  const body = String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return b64ToBytes(body);
}

/** ES256 JWT for the App Store Server API (valid 20 minutes). */
export async function appleApiToken(env, now = Date.now()) {
  if (!appleApiConfigured(env) || !appleBundleConfigured(env)) throw new Error('Apple API keys are not configured');
  const key = await crypto.subtle.importKey('pkcs8', pkcs8Der(env.APPLE_PRIVATE_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000);
  const input = `${b64urlJson({ alg: 'ES256', kid: env.APPLE_KEY_ID, typ: 'JWT' })}.${b64urlJson({ iss: env.APPLE_ISSUER_ID, iat, exp: iat + 1200, aud: 'appstoreconnect-v1', bid: env.APPLE_BUNDLE_ID })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: { name: 'SHA-256' } }, key, enc.encode(input));
  return `${input}.${b64urlOf(sig)}`;
}

/**
 * GET /inApps/v1/subscriptions/{originalTransactionId} → { transaction, renewal } (both verified), or null when Apple
 * does not know the subscription in either environment.
 */
export async function fetchAppleSubscription(env, originalTransactionId, { fetchFn = fetch } = {}) {
  const token = await appleApiToken(env);
  for (const host of APPLE_HOSTS) {
    const res = await fetchFn(`${host}/inApps/v1/subscriptions/${encodeURIComponent(originalTransactionId)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 404) continue; // not in this environment: try the other one
    if (!res.ok) throw new Error(`App Store Server API ${res.status}`);
    const data = await res.json();
    const item = (data.data || [])[0];
    const last = item && (item.lastTransactions || []).find((t) => String(t.originalTransactionId) === String(originalTransactionId));
    if (!last) return null;
    const transaction = await verifyAppleJws(last.signedTransactionInfo, { roots: rootsFor(env) });
    const renewal = last.signedRenewalInfo ? await verifyAppleJws(last.signedRenewalInfo, { roots: rootsFor(env) }) : {};
    return { transaction, renewal };
  }
  return null;
}

/** Apple transaction (+ renewal info) → the state plusStore.js stores. */
export function appleSnapshot(tx, renewal = {}, now = Date.now()) {
  const expires = tx.expiresDate ? new Date(Number(tx.expiresDate)) : null;
  const renewing = Number(renewal.autoRenewStatus) === 1;
  let status;
  if (tx.revocationDate) status = 'refunded';
  else if (!expires || expires.getTime() <= now) status = 'expired';
  else status = renewal.autoRenewStatus === undefined || renewing ? 'active' : 'cancelled';
  return {
    platform: 'ios',
    storeRef: String(tx.originalTransactionId),
    productId: String(tx.productId || ''),
    status,
    autoRenew: status === 'active' && renewing,
    expiresAt: expires ? expires.toISOString() : null,
    latestRef: tx.transactionId ? String(tx.transactionId) : null,
    environment: tx.environment || null,
    bundleId: tx.bundleId || null,
    inTrial: Number(tx.offerType) === 1,
    signedAt: tx.signedDate ? new Date(Number(tx.signedDate)).toISOString() : new Date(now).toISOString(),
    acknowledged: true, // iOS: the app finishes the transaction itself
  };
}
