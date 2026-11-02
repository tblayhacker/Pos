import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { ENV } from "./env";

const PREFIX = "enc:v1:";
function encryptionKey(): Buffer {
  const secret = ENV.cookieSecret;
  if (!secret || secret.length < 32) {
    throw new Error("MANUS_JWT_SECRET must contain at least 32 characters to encrypt identity numbers");
  }
  return createHmac("sha256", secret).update("branchpos:identity-number:aes-256-gcm:v1", "utf8").digest();
}

export function encryptIdentityNumber(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(PREFIX, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptIdentityNumber(value: string): string {
  if (!value.startsWith(PREFIX)) throw new Error("Identity number is legacy plaintext and cannot be decrypted safely");
  const [ivText, tagText, ciphertextText] = value.slice(PREFIX.length).split(":");
  if (!ivText || !tagText || !ciphertextText) throw new Error("Invalid encrypted identity-number format");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAAD(Buffer.from(PREFIX, "utf8"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
}
