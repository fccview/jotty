import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";

const PREFIX = "scrypt$";
const SEPARATOR = "$";
const SALT_BYTES = 16;
const KEYLEN = 64;
const OPTS = { N: 16384, r: 8, p: 1 };

export const hashPassword = (password: string): string => {
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, KEYLEN, OPTS);
  return `${PREFIX}${salt.toString("base64")}${SEPARATOR}${hash.toString("base64")}`;
};

export const isLegacyHash = (stored: string): boolean =>
  !stored.startsWith(PREFIX);

export const verifyPassword = (password: string, stored: string): boolean => {
  if (!stored) return false;

  if (stored.startsWith(PREFIX)) {
    const parts = stored.split(SEPARATOR);
    if (parts.length !== 3) return false;

    const salt = Buffer.from(parts[1], "base64");
    const expected = Buffer.from(parts[2], "base64");
    if (salt.length !== SALT_BYTES || expected.length !== KEYLEN) return false;

    try {
      const actual = scryptSync(password, salt, KEYLEN, OPTS);
      return timingSafeEqual(actual, expected);
    } catch (error) {
      console.error("Failed to verify password hash:", error);
      return false;
    }
  }

  const actual = createHash("sha256").update(password).digest();
  const expected = Buffer.from(stored, "hex");

  return (
    actual.length === expected.length && timingSafeEqual(actual, expected)
  );
};
