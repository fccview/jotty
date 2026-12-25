import { createHash, randomBytes, scrypt, timingSafeEqual } from "crypto";
import { gated } from "../lib/concurrency";

type ScryptCost = { N: number; r: number; p: number };

const SCHEME = "scrypt";
const SEPARATOR = "$";
const SALT_BYTES = 16;
const KEYLEN = 64;
const MAX_MEM = 256 * 1024 * 1024;
const COST: ScryptCost = { N: 16384, r: 8, p: 1 };
const HASHES_AT_ONCE = 2;
const LEGACY_HASH = /^[0-9a-f]{64}$/i;

const _derive = (password: string, salt: Buffer, cost: ScryptCost): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scrypt(password, salt, KEYLEN, { ...cost, maxmem: MAX_MEM }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );

const _matches = (actual: Buffer, expected: Buffer): boolean =>
  actual.length === expected.length && timingSafeEqual(actual, expected);

const _parse = (stored: string) => {
  const [scheme, n, r, p, salt, key, ...rest] = stored.split(SEPARATOR);
  if (scheme !== SCHEME || key === undefined || rest.length) return null;

  const cost: ScryptCost = { N: Number(n), r: Number(r), p: Number(p) };
  if (!Object.values(cost).every((value) => Number.isSafeInteger(value) && value > 0)) {
    return null;
  }

  const saltBytes = Buffer.from(salt, "base64");
  const keyBytes = Buffer.from(key, "base64");
  if (saltBytes.length !== SALT_BYTES || keyBytes.length !== KEYLEN) return null;

  return { cost, salt: saltBytes, key: keyBytes };
};

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(SALT_BYTES);
  const key = await _derive(password, salt, COST);

  return [SCHEME, COST.N, COST.r, COST.p, salt.toString("base64"), key.toString("base64")].join(
    SEPARATOR,
  );
};

export const needsRehash = (stored: string): boolean => {
  const parsed = _parse(stored);
  if (!parsed) return true;

  return parsed.cost.N !== COST.N || parsed.cost.r !== COST.r || parsed.cost.p !== COST.p;
};

const _inTurn = gated(HASHES_AT_ONCE);

const _isQuick = (stored?: string): boolean => !stored || !_parse(stored);

export const verifyUnhurried = (password: string, stored?: string): Promise<boolean> =>
  _inTurn(async () => {
    const fits = await verifyPassword(password, stored);
    if (!fits && _isQuick(stored)) await hashPassword(password);
    return fits;
  });

export const verifyPassword = async (password: string, stored?: string): Promise<boolean> => {
  if (!stored) return false;

  if (LEGACY_HASH.test(stored)) {
    return _matches(createHash("sha256").update(password).digest(), Buffer.from(stored, "hex"));
  }

  const parsed = _parse(stored);
  if (!parsed) return false;

  try {
    return _matches(await _derive(password, parsed.salt, parsed.cost), parsed.key);
  } catch (error) {
    console.error("Failed to verify password hash:", error);
    return false;
  }
};
