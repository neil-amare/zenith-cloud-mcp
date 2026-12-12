const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const aesKeyCache = new Map<string, Promise<CryptoKey>>();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return fromBase64(padded);
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ab = textEncoder.encode(a);
  const bb = textEncoder.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  const cached = aesKeyCache.get(secret);
  if (cached) {
    // Promote on hit for true LRU eviction
    aesKeyCache.delete(secret);
    aesKeyCache.set(secret, cached);
    return cached;
  }
  const promise = (async () => {
    const hash = await crypto.subtle.digest("SHA-256", textEncoder.encode(secret));
    return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  })();
  if (aesKeyCache.size >= 16) {
    const oldest = aesKeyCache.keys().next().value;
    if (oldest !== undefined) aesKeyCache.delete(oldest);
  }
  aesKeyCache.set(secret, promise);
  promise.catch(() => aesKeyCache.delete(secret));
  return promise;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const cached = hmacKeyCache.get(secret);
  if (cached) {
    hmacKeyCache.delete(secret);
    hmacKeyCache.set(secret, cached);
    return cached;
  }
  const promise = crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  if (hmacKeyCache.size >= 16) {
    const oldest = hmacKeyCache.keys().next().value;
    if (oldest !== undefined) hmacKeyCache.delete(oldest);
  }
  hmacKeyCache.set(secret, promise);
  promise.catch(() => hmacKeyCache.delete(secret));
  return promise;
}

export async function encryptJson(secret: string, value: unknown): Promise<{ ciphertext: string; iv: string }> {
  const key = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = textEncoder.encode(JSON.stringify(value));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  return { ciphertext: toBase64(encrypted), iv: toBase64(iv) };
}

export async function decryptJson<T = unknown>(secret: string, ciphertext: string, iv: string): Promise<T> {
  const key = await importAesKey(secret);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) as BufferSource },
    key,
    fromBase64(ciphertext) as BufferSource,
  );
  return JSON.parse(textDecoder.decode(plain)) as T;
}

export async function hmacSign(secret: string, payload: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload)));
  return toBase64Url(sig);
}

export async function hmacVerify(secret: string, payload: string, sig: string): Promise<boolean> {
  const expected = await hmacSign(secret, payload);
  return timingSafeEqual(expected, sig);
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function decodeBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export async function generateTotp(secretBase32: string, nowMs = Date.now(), stepSec = 30): Promise<string> {
  const keyBytes = decodeBase32(secretBase32);
  const counter = Math.floor(nowMs / 1000 / stepSec);
  const msg = new Uint8Array(8);
  let c = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    msg[i] = Number(c & 0xffn);
    c >>= 8n;
  }
  const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const hash = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg as BufferSource));
  const offset = hash[hash.length - 1] & 0x0f;
  const code =
    (((hash[offset] & 0x7f) << 24) |
      ((hash[offset + 1] & 0xff) << 16) |
      ((hash[offset + 2] & 0xff) << 8) |
      (hash[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, "0");
}

export async function verifyTotp(secretBase32: string, code: string, nowMs = Date.now(), windowSteps = 1): Promise<boolean> {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = await generateTotp(secretBase32, nowMs + delta * 30_000);
    if (timingSafeEqual(expected, clean)) return true;
  }
  return false;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? textEncoder.encode(input) : input;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", textEncoder.encode(verifier)));
  return toBase64Url(digest);
}

export function randomToken(byteLength = 32): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

