import crypto from "node:crypto";
import { getServerEnv } from "@/lib/env";

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 10) {
    throw new Error("Password must be at least 10 characters long.");
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_COST, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLELIZATION },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      }
    );
  });

  return `scrypt$${SCRYPT_COST}$${SCRYPT_BLOCK_SIZE}$${SCRYPT_PARALLELIZATION}$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }

  const cost = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallelization = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];

  if (!salt || !expectedHex || !Number.isFinite(cost)) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedHex, "hex");
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      expectedBuffer.length,
      { N: cost, r: blockSize, p: parallelization },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      }
    );
  });

  if (derived.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(derived, expectedBuffer);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(rawToken: string): string {
  const secret = getServerEnv().SESSION_SECRET;
  return crypto.createHmac("sha256", secret).update(rawToken).digest("hex");
}

export function signInternalServiceRequest(
  companyId: string,
  body: string,
  timestampSeconds = Math.floor(Date.now() / 1000)
): { timestamp: string; signature: string } {
  const secret = getServerEnv().INTERNAL_SERVICE_SECRET;
  const timestamp = String(timestampSeconds);
  const payload = `${timestamp}.${companyId}.${body}`;
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return { timestamp, signature };
}

export function verifyInternalServiceSignature(params: {
  companyId: string;
  body: string;
  timestamp: string;
  signature: string;
  maxAgeSeconds?: number;
  nowSeconds?: number;
}): boolean {
  const {
    companyId,
    body,
    timestamp,
    signature,
    maxAgeSeconds = 60,
    nowSeconds = Math.floor(Date.now() / 1000),
  } = params;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > maxAgeSeconds) {
    return false;
  }

  const expected = signInternalServiceRequest(companyId, body, ts).signature;
  const sigBuf = Buffer.from(signature, "hex");
  const expBuf = Buffer.from(expected, "hex");
  if (sigBuf.length === 0 || sigBuf.length !== expBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function encryptSecret(plaintext: string): string {
  const key = Buffer.from(getServerEnv().ENCRYPTION_MASTER_KEY, "hex");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString("hex")}.${authTag.toString("hex")}.${encrypted.toString("hex")}`;
}

function decryptWithKeyHex(ivHex: string, tagHex: string, dataHex: string, keyHex: string): string {
  const key = Buffer.from(keyHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(".");
  let ivHex: string;
  let tagHex: string;
  let dataHex: string;

  if (parts.length === 4 && parts[0] === "v1") {
    [, ivHex, tagHex, dataHex] = parts;
  } else if (parts.length === 3) {
    [ivHex, tagHex, dataHex] = parts;
  } else {
    throw new Error("Invalid encrypted secret format.");
  }

  const env = getServerEnv();
  try {
    return decryptWithKeyHex(ivHex, tagHex, dataHex, env.ENCRYPTION_MASTER_KEY);
  } catch (primaryErr) {
    if (env.ENCRYPTION_MASTER_KEY_PREVIOUS) {
      return decryptWithKeyHex(ivHex, tagHex, dataHex, env.ENCRYPTION_MASTER_KEY_PREVIOUS);
    }
    throw primaryErr;
  }
}

export function rotateEncryptedSecret(ciphertext: string): string {
  const plaintext = decryptSecret(ciphertext);
  return encryptSecret(plaintext);
}
