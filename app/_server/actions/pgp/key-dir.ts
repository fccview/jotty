import fs from "fs/promises";
import path from "path";
import { DATA_DIR, USERS_FILE } from "@/app/_consts/files";
import { readJsonFile } from "@/app/_server/actions/file";
import { User } from "@/app/_types";

export const KEY_TYPES = ["public", "private"] as const;
export type KeyType = (typeof KEY_TYPES)[number];

export const isKeyType = (value: unknown): value is KeyType =>
  KEY_TYPES.includes(value as KeyType);

export const keyFile = (keysDir: string, keyType: KeyType): string =>
  path.join(keysDir, `${keyType}.asc`);

export const defaultKeyDir = (username: string): string =>
  path.join(process.cwd(), DATA_DIR, "encryption", username);

const _realOr = async (target: string): Promise<string> => {
  try {
    return await fs.realpath(target);
  } catch {
    return path.resolve(target);
  }
};

export const keyPathTrespasses = async (
  username: string,
  customPath: string,
): Promise<boolean> => {
  if (!path.isAbsolute(customPath) || customPath.includes("\0")) return true;

  const real = await _realOr(customPath);
  const dataRoot = await _realOr(path.join(process.cwd(), DATA_DIR));
  const ownDir = await _realOr(defaultKeyDir(username));
  const within = (base: string) =>
    real === base || real.startsWith(base + path.sep);

  return within(dataRoot) && !within(ownDir);
};

export const claimantAmong = async (
  users: User[],
  username: string,
  customPath: string,
): Promise<string | null> => {
  const real = await _realOr(customPath);

  for (const other of users) {
    const theirs = other.encryptionSettings?.customKeyPath;
    if (other.username === username || !theirs) continue;
    if ((await _realOr(theirs)) === real) return other.username;
  }

  return null;
};

export const keyPathClaimant = async (
  username: string,
  customPath: string,
): Promise<string | null> => {
  const users = await readJsonFile(USERS_FILE);
  return Array.isArray(users) ? claimantAmong(users as User[], username, customPath) : null;
};

export const encryptionDirOf = async (
  user: Pick<User, "username" | "encryptionSettings">,
  users?: User[],
): Promise<string | null> => {
  const customPath = user.encryptionSettings?.customKeyPath;
  if (!customPath) return defaultKeyDir(user.username);

  if (await keyPathTrespasses(user.username, customPath)) {
    console.warn("Ignoring custom key path inside the data folder for", user.username);
    return defaultKeyDir(user.username);
  }

  const claimant = users
    ? await claimantAmong(users, user.username, customPath)
    : await keyPathClaimant(user.username, customPath);
  if (claimant) {
    console.warn(
      `Refusing custom key path shared by ${user.username} and ${claimant}, an admin has to give one of them a different folder`,
    );
    return null;
  }

  return customPath;
};
