import {
  createHash,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

const N = 32768;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
function derive(secret: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      secret,
      salt,
      KEY_LENGTH,
      { N, r: R, p: P, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      }
    );
  });
}
export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(secret, salt);
  return `scrypt$${N}$${R}$${P}$${salt.toString("hex")}$${key.toString("hex")}`;
}
export async function verifySecret(
  secret: string,
  encoded: string | null | undefined
): Promise<boolean> {
  if (!encoded) return false;
  const parts = encoded.split("$");
  if (
    parts.length !== 6 ||
    parts[0] !== "scrypt" ||
    parts[1] !== String(N) ||
    parts[2] !== String(R) ||
    parts[3] !== String(P) ||
    !/^[a-f0-9]{32}$/.test(parts[4]) ||
    !/^[a-f0-9]{64}$/.test(parts[5])
  )
    return false;
  const actual = await derive(secret, Buffer.from(parts[4], "hex"));
  return timingSafeEqual(actual, Buffer.from(parts[5], "hex"));
}
let dummyHash: Promise<string> | undefined;
/** Unknown identifiers do the same slow verification, with a process-random secret. */
export async function verifyOrDummy(
  secret: string,
  encoded?: string | null
): Promise<boolean> {
  dummyHash ??= hashSecret(randomBytes(32).toString("hex"));
  const valid = await verifySecret(secret, encoded || (await dummyHash));
  return Boolean(encoded) && valid;
}
export const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const newSessionToken = () => randomBytes(32).toString("base64url");
export const newChallengeCode = () =>
  String(randomInt(0, 1_000_000)).padStart(6, "0");
