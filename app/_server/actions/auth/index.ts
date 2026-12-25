"use server";

import { OIDC_LOGIN_URL, OidcCookies, SsoRefusals } from "@/app/_consts/sso";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes, randomUUID } from "crypto";
import path from "path";
import {
  createSession,
  isPendingMfaLive,
  readSessionData,
  removeSession,
  swapSession,
} from "../session/store";
import {
  MFA_PENDING_TTL_SECONDS,
  SESSION_MAX_AGE_SECONDS,
} from "@/app/_consts/sessions";
import {
  ensureCorDirsAndFiles,
  ensureDir,
  readJsonFile,
  writeJsonFile,
} from "../file";
import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import fs from "fs/promises";
import { CHECKLISTS_DIR, NOTES_DIR, USERS_FILE } from "@/app/_consts/files";
import { logAuthEvent } from "../log";
import { getUsername, hasUsers } from "../users";
import { ensureUser } from "../users/ensure-user";
import { AccountRefusal, accountRefusal, homeRefusal, usernameRefusal } from "../users/core";
import type { User as UserRecord } from "@/app/_types";
import { findUserRecord, mutateUsers, touchUsersFile } from "../users/records";
import { withFileLock } from "../lib/file-lock";
import {
  isEnvEnabled,
  isSecureEnv,
  getAuthMode,
  getSessionCookieName,
  getMfaPendingCookieName,
} from "@/app/_utils/env-utils";
import { ldapLogin } from "./ldap";
import { Ghost, ghostOf, haunt } from "./ghosts";
import { hashPassword, inTurn, needsRehash, verifyUnhurried } from "./password";
import { decryptMfaSecret, isKeyedMfaSecret, settleMfaSecret } from "../mfa/secret";

interface User {
  username: string;
  passwordHash: string;
  isAdmin: boolean;
  isSuperAdmin?: boolean;
  createdAt?: string;
  lastLogin?: string;
  failedLoginAttempts?: number;
  nextAllowedLoginAttempt?: string;
  mfaEnabled?: boolean;
  mfaSecret?: string;
  mfaRecoveryCode?: string;
}

interface LoginRefusal {
  error: string;
  attemptsRemaining?: number;
  failedAttempts?: number;
  lockedUntil?: string;
  waitSeconds?: number;
}

interface Glimpse {
  hash?: string;
  fits: boolean;
}

interface LdapPass {
  username: string;
  isAdmin: boolean;
}

const _rehashStale = async (user: User, password: string): Promise<boolean> => {
  if (!needsRehash(user.passwordHash)) return false;

  const mfaSecret = await settleMfaSecret(user);
  if (mfaSecret && !isKeyedMfaSecret(mfaSecret)) return false;

  user.mfaSecret = mfaSecret;
  user.passwordHash = await hashPassword(password);
  return true;
};

const _generateSessionId = (): string => randomBytes(32).toString("hex");

async function _setSessionCookie(
  sessionId: string,
  cookieName: string,
  maxAge?: number,
) {
  const opts: Parameters<Awaited<ReturnType<typeof cookies>>["set"]>[2] = {
    httpOnly: true,
    secure: isSecureEnv(),
    sameSite: "lax",
    path: "/",
  };
  if (maxAge !== undefined) opts.maxAge = maxAge;
  (await cookies()).set(cookieName, sessionId, opts);
}

const _nextStop = async (username: string): Promise<string> => {
  const jar = await cookies();
  const awaited = jar.get(OidcCookies.LINK)?.value;
  if (!awaited) return "/";

  jar.delete(OidcCookies.LINK);
  return getAuthMode() === "oidc" && awaited === username ? OIDC_LOGIN_URL : "/";
};

async function _handleFailedLogin(
  users: User[],
  username: string,
  bruteforceProtectionDisabled: boolean,
) {
  const user = _findUser(users, username);

  if (!bruteforceProtectionDisabled) {
    const suspect = user ?? ghostOf(username);
    const { failedAttempts, delayMs, lockedUntil } = _chalkStrike(suspect);

    if (!user) haunt(suspect);
    if (users.length > 0) await writeJsonFile(users, USERS_FILE);

    await logAuthEvent(
      "login",
      username,
      false,
      `Invalid credentials - attempt ${failedAttempts}`,
    );

    const attemptsRemaining = Math.max(0, 4 - failedAttempts);
    const waitSeconds = delayMs > 0 ? Math.ceil(delayMs / 1000) : 0;

    return {
      error:
        delayMs > 0
          ? "Too many failed attempts"
          : "Invalid username or password",
      attemptsRemaining,
      failedAttempts,
      ...(lockedUntil && { lockedUntil, waitSeconds }),
    };
  }

  await logAuthEvent("login", username, false, "Invalid username or password");
  return {
    error: "Invalid username or password",
    attemptsRemaining: undefined as number | undefined,
    failedAttempts: undefined as number | undefined,
    lockedUntil: undefined as string | undefined,
    waitSeconds: undefined as number | undefined,
  };
}

/**
 * 🧙‍♂️
 */
const _youShallNotPass = (attempts: number): number => {
  if (attempts <= 3) return 0;

  return Math.pow(2, attempts - 4) * 10 * 1000;
};

const _chalkStrike = (user: Ghost) => {
  const failedAttempts = (user.failedLoginAttempts || 0) + 1;
  const delayMs = _youShallNotPass(failedAttempts);
  const lockedUntil =
    delayMs > 0 ? new Date(Date.now() + delayMs).toISOString() : undefined;

  user.failedLoginAttempts = failedAttempts;
  user.nextAllowedLoginAttempt = lockedUntil;

  return { failedAttempts, delayMs, lockedUntil };
};

const REGISTRATION_CLOSED = {
  error: "Registration is closed. Contact an administrator to create an account.",
};

export const register = async (formData: FormData) => {
  const username = formData.get("username") as string;
  const password = formData.get("password") as string;
  const confirmPassword = formData.get("confirmPassword") as string;

  if (!username || !password || !confirmPassword) {
    return { error: "All fields are required" };
  }

  if (password !== confirmPassword) {
    return { error: "Passwords do not match" };
  }

  const refusal = usernameRefusal([], username);
  if (refusal) return { error: await accountRefusal(refusal) };

  if (await hasUsers()) return REGISTRATION_CLOSED;

  const newUser: UserRecord = {
    uuid: randomUUID(),
    username,
    passwordHash: await hashPassword(password),
    isAdmin: true,
    isSuperAdmin: true,
    preferredDateFormat: "system",
    preferredTimeFormat: "system",
  };

  const opened = await mutateUsers((users) => {
    if (users.length > 0) return null;
    users.push(newUser);
    return true;
  });

  if (!opened) return REGISTRATION_CLOSED;

  await ensureCorDirsAndFiles();

  const sessionId = _generateSessionId();

  await createSession(sessionId, username, "local", true);

  await _setSessionCookie(sessionId, getSessionCookieName(), SESSION_MAX_AGE_SECONDS);

  const userChecklistDir = path.join(
    process.cwd(),
    "data",
    CHECKLISTS_FOLDER,
    username,
  );
  await fs.mkdir(userChecklistDir, { recursive: true });

  await ensureDir(CHECKLISTS_DIR(username));
  await ensureDir(NOTES_DIR(username));

  await logAuthEvent("register", username, true);

  redirect("/");
};

const _readUsers = async (): Promise<User[]> => (await readJsonFile(USERS_FILE)) || [];

const _findUser = (users: User[], username: string): User | undefined =>
  users.find((u: User) => u.username.toLowerCase() === username.toLowerCase());

const _usersLocked = async <T>(task: () => Promise<T>): Promise<T> =>
  withFileLock(await touchUsersFile(), task);

const _lockedUntil = (user: Ghost): number =>
  user.nextAllowedLoginAttempt ? new Date(user.nextAllowedLoginAttempt).getTime() : 0;

const _rateLimited = async (
  account: User | undefined,
  username: string,
  bruteforceProtectionDisabled: boolean,
): Promise<LoginRefusal | null> => {
  if (bruteforceProtectionDisabled) return null;

  const user = account ?? ghostOf(username);

  const now = Date.now();
  const nextAllowedTime = _lockedUntil(user);

  if (nextAllowedTime <= now) return null;

  const waitSeconds = Math.ceil((nextAllowedTime - now) / 1000);
  await logAuthEvent(
    "login",
    username,
    false,
    `Rate limited - attempt ${(user.failedLoginAttempts || 0) + 1}`,
  );
  return {
    error: "Too many failed attempts",
    lockedUntil: user.nextAllowedLoginAttempt,
    attemptsRemaining: 0,
    waitSeconds,
  };
};

const _judgeLdap = async (
  username: string,
  password: string,
  bruteforceProtectionDisabled: boolean,
): Promise<LoginRefusal | LdapPass> => {
  const user = _findUser(await _readUsers(), username);
  const limited = await _rateLimited(user, username, bruteforceProtectionDisabled);
  if (limited) return limited;

  const ldapResult = await ldapLogin(username, password);

  if (!ldapResult.ok && ldapResult.kind === "connection_error") {
    await logAuthEvent("login", username, false, "LDAP connection error");
    return { error: "Authentication service unavailable" };
  }

  const refusal = await _usersLocked(async () => {
    const users = await _readUsers();
    const lockedMeanwhile = await _rateLimited(
      _findUser(users, username),
      username,
      bruteforceProtectionDisabled,
    );
    if (lockedMeanwhile) return lockedMeanwhile;
    if (ldapResult.ok || ldapResult.kind === "unauthorized") return null;
    return _handleFailedLogin(users, username, bruteforceProtectionDisabled);
  });
  if (refusal) return refusal;

  if (!ldapResult.ok) redirect("/auth/login?error=unauthorized");

  return { username: ldapResult.username, isAdmin: ldapResult.isAdmin };
};

const _sizeUp = async (
  username: string,
  password: string,
  bruteforceProtectionDisabled: boolean,
): Promise<LoginRefusal | Glimpse> => {
  const limited = await _rateLimited(
    _findUser(await _readUsers(), username),
    username,
    bruteforceProtectionDisabled,
  );
  if (limited) return limited;

  const glimpse = await inTurn(async () => {
    const user = _findUser(await _readUsers(), username);
    const isLocked = _lockedUntil(user ?? ghostOf(username)) > Date.now();
    if (isLocked && !bruteforceProtectionDisabled) return null;

    return { hash: user?.passwordHash, fits: await verifyUnhurried(password, user?.passwordHash) };
  });

  return glimpse ?? _sizeUp(username, password, bruteforceProtectionDisabled);
};

const _judgeLocal = async (
  glimpse: Glimpse,
  username: string,
  password: string,
  rememberMe: boolean,
  bruteforceProtectionDisabled: boolean,
): Promise<LoginRefusal | undefined> => {
  const users = await _readUsers();
  const user = _findUser(users, username);
  const limited = await _rateLimited(user, username, bruteforceProtectionDisabled);
  if (limited) return limited;

  const fits =
    user?.passwordHash === glimpse.hash
      ? glimpse.fits
      : await verifyUnhurried(password, user?.passwordHash);
  if (!user || !fits) {
    return await _handleFailedLogin(users, username, bruteforceProtectionDisabled);
  }

  if (user.mfaEnabled) {
    if (await _rehashStale(user, password)) {
      try {
        await writeJsonFile(users, USERS_FILE);
      } catch (error) {
        console.error(
          `Failed to persist migrated password hash for ${user.username}:`,
          error,
        );
      }
    }

    const pendingSessionId = _generateSessionId();
    await _setSessionCookie(pendingSessionId, getMfaPendingCookieName(), MFA_PENDING_TTL_SECONDS);
    await createSession(pendingSessionId, user.username, "pending-mfa", rememberMe);

    redirect("/auth/verify-mfa");
  }

  await _rehashStale(user, password);

  user.lastLogin = new Date().toISOString();
  user.failedLoginAttempts = 0;
  user.nextAllowedLoginAttempt = undefined;
  await writeJsonFile(users, USERS_FILE);

  const sessionId = _generateSessionId();
  const maxAge = rememberMe ? SESSION_MAX_AGE_SECONDS : undefined;

  await createSession(sessionId, user.username, "local", rememberMe);
  await _setSessionCookie(sessionId, getSessionCookieName(), maxAge);
  await logAuthEvent("login", user.username, true);

  redirect(await _nextStop(user.username));
};

export const login = async (
  formData: FormData,
): Promise<LoginRefusal | undefined> => {
  const username = formData.get("username");
  const password = formData.get("password");
  const rememberMe = formData.get("rememberMe") === "true";

  if (!username || !password || typeof username !== "string" || typeof password !== "string") {
    return { error: "Username and password are required" };
  }

  const bruteforceProtectionDisabled =
    isEnvEnabled(process.env.DISABLE_BRUTEFORCE_PROTECTION);

  if (getAuthMode() !== "ldap") {
    const glimpse = await _sizeUp(username, password, bruteforceProtectionDisabled);
    if ("error" in glimpse) return glimpse;

    return _usersLocked(() =>
      _judgeLocal(glimpse, username, password, rememberMe, bruteforceProtectionDisabled),
    );
  }

  const ldapUser = await _judgeLdap(username, password, bruteforceProtectionDisabled);
  if ("error" in ldapUser) return ldapUser;

  const ldapRefusal = (await findUserRecord(ldapUser.username))
    ? homeRefusal(ldapUser.username)
    : usernameRefusal([], ldapUser.username);
  if (ldapRefusal) return { error: await accountRefusal(ldapRefusal) };

  const admission = await ensureUser(ldapUser.username, ldapUser.isAdmin);
  if (admission.refusal) {
    const refusal =
      admission.refusal === SsoRefusals.TAKEN
        ? AccountRefusal.TAKEN
        : (usernameRefusal([], ldapUser.username) ?? AccountRefusal.UNSHAREABLE);
    return { error: await accountRefusal(refusal) };
  }

  const ldapSessionId = _generateSessionId();
  const ldapMaxAge = rememberMe ? SESSION_MAX_AGE_SECONDS : undefined;
  await createSession(ldapSessionId, ldapUser.username, "ldap", rememberMe);
  await _setSessionCookie(ldapSessionId, getSessionCookieName(), ldapMaxAge);
  await logAuthEvent("login", ldapUser.username, true);

  redirect("/");
};

export const logout = async () => {
  const username = await getUsername();
  const cookieName = getSessionCookieName();
  const sessionId = (await cookies()).get(cookieName)?.value;

  if (sessionId) {
    try {
      await removeSession(sessionId);

      (await cookies()).delete(cookieName);
    } catch (error) {
      (await cookies()).delete(cookieName);
    }
  }

  await logAuthEvent("logout", username || "unknown", true);

  if (getAuthMode() === "oidc") {
    redirect("/api/oidc/logout");
  } else {
    redirect("/auth/login");
  }
};

const _mfaCodeMatches = async (
  user: User,
  code: string,
  useBackupCode: boolean,
): Promise<boolean> => {
  if (useBackupCode) {
    return user.mfaRecoveryCode === createHash("sha256").update(code).digest("hex");
  }

  if (!user.mfaSecret) return false;

  const speakeasy = require("speakeasy");
  const secret = await decryptMfaSecret(user);

  return speakeasy.totp.verify({
    secret,
    encoding: "base32",
    token: code,
    window: 2,
  });
};

const _judgeMfa = async (
  username: string,
  code: string,
  useBackupCode: boolean,
  bruteforceProtectionDisabled: boolean,
): Promise<LoginRefusal | null> => {
  const users = await _readUsers();
  const user = _findUser(users, username);

  if (!user?.mfaEnabled) return { error: "MFA not enabled for this user" };
  if (!useBackupCode && !user.mfaSecret) {
    return { error: "MFA not properly configured" };
  }

  const limited = await _rateLimited(user, username, bruteforceProtectionDisabled);
  if (limited) return limited;

  if (!(await _mfaCodeMatches(user, code, useBackupCode))) {
    if (bruteforceProtectionDisabled) {
      await logAuthEvent("login", username, false, "Invalid MFA code");
      return { error: "Invalid code" };
    }

    const { failedAttempts, delayMs, lockedUntil } = _chalkStrike(user);
    await writeJsonFile(users, USERS_FILE);
    await logAuthEvent(
      "login",
      username,
      false,
      `Invalid MFA code - attempt ${failedAttempts}`,
    );

    return {
      error: lockedUntil ? "Too many failed attempts" : "Invalid code",
      ...(lockedUntil && { lockedUntil, waitSeconds: Math.ceil(delayMs / 1000) }),
    };
  }

  user.lastLogin = new Date().toISOString();
  user.failedLoginAttempts = 0;
  user.nextAllowedLoginAttempt = undefined;
  await writeJsonFile(users, USERS_FILE);

  return null;
};

export const verifyMfaLogin = async (formData: FormData) => {
  const code = formData.get("code") as string;
  const useBackupCode = formData.get("useBackupCode") === "true";

  if (!code) {
    return { error: "Code is required" };
  }

  const pendingCookieName = getMfaPendingCookieName();

  const pendingSessionId = (await cookies()).get(pendingCookieName)?.value;

  if (!pendingSessionId) {
    return { error: "No pending MFA session" };
  }

  const sessionDataStore = await readSessionData();
  const pending = sessionDataStore[pendingSessionId];
  const username = isPendingMfaLive(pending) ? pending.username : undefined;

  if (!username) {
    return { error: "Invalid session" };
  }

  const rememberMe = pending?.rememberMe ?? false;
  const bruteforceProtectionDisabled =
    isEnvEnabled(process.env.DISABLE_BRUTEFORCE_PROTECTION);

  const refusal = await _usersLocked(() =>
    _judgeMfa(username, code, useBackupCode, bruteforceProtectionDisabled),
  );
  if (refusal) return refusal;

  const sessionId = _generateSessionId();
  const maxAge = rememberMe ? SESSION_MAX_AGE_SECONDS : undefined;

  await swapSession(pendingSessionId, sessionId, username, "local", rememberMe);

  (await cookies()).delete(pendingCookieName);
  await _setSessionCookie(sessionId, getSessionCookieName(), maxAge);

  await logAuthEvent("login", username, true);

  redirect(await _nextStop(username));
};
