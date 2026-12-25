import fs from "fs/promises";
import path from "path";
import { cookies, headers } from "next/headers";
import { Result } from "@/app/_types";
import { SESSION_DATA_FILE, SESSIONS_FILE } from "@/app/_consts/files";
import { MFA_PENDING_TTL_SECONDS } from "@/app/_consts/sessions";
import { getSessionCookieName } from "@/app/_utils/env-utils";
import { isActivityStale, isSessionExpired } from "@/app/_utils/session-age";
import { readJsonFile, writeJsonFile } from "../file";
import { withFileLock } from "../lib/file-lock";

export type LoginType = "local" | "sso" | "ldap" | "pending-mfa";

export interface SessionData {
  id: string;
  username: string;
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  lastActivity: string;
  loginType?: LoginType;
  rememberMe?: boolean;
}

export interface Session {
  [key: string]: string;
}

export interface SessionStore {
  sessions: Session;
  data: Record<string, SessionData>;
}

const EMPTY_STORE = "{}";

const touchStoreFiles = async (): Promise<string> => {
  const sessionsPath = path.join(process.cwd(), SESSIONS_FILE);
  const dataPath = path.join(process.cwd(), SESSION_DATA_FILE);

  await fs.mkdir(path.dirname(sessionsPath), { recursive: true });

  for (const target of [sessionsPath, dataPath]) {
    try {
      await fs.access(target);
    } catch {
      await fs.writeFile(target, EMPTY_STORE, "utf-8");
    }
  }

  return sessionsPath;
};

const ownKeysOnly = <T>(parsed: unknown): Record<string, T> =>
  Object.assign(
    Object.create(null),
    parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {},
  );

export const readSessionMap = async (): Promise<Session> =>
  ownKeysOnly<string>(await readJsonFile(SESSIONS_FILE));

export const readSessionMeta = async (): Promise<
  Record<string, SessionData>
> => ownKeysOnly<SessionData>(await readJsonFile(SESSION_DATA_FILE));

/**
 * Every read-modify-write of the two session files goes through here. Both are
 * held under one lock because a session id and its metadata have to land
 * together. The mutator sees the freshest store; returning null aborts the write.
 */
export const mutateSessions = async <T>(
  mutator: (store: SessionStore) => Promise<T | null> | T | null,
): Promise<T | null> => {
  try {
    return await withFileLock(await touchStoreFiles(), async () => {
      const store: SessionStore = {
        sessions: await readSessionMap(),
        data: await readSessionMeta(),
      };

      const outcome = await mutator(store);

      if (outcome === null) return null;

      await writeJsonFile(store.sessions, SESSIONS_FILE);
      await writeJsonFile(store.data, SESSION_DATA_FILE);

      return outcome;
    });
  } catch (error) {
    console.error("Failed to update sessions:", error);
    return null;
  }
};

const _stamp = async (
  sessionId: string,
  username: string,
  loginType: LoginType,
  rememberMe?: boolean,
): Promise<SessionData> => {
  const headersList = await headers();
  const forwarded = headersList.get("x-forwarded-for");
  const realIp = headersList.get("x-real-ip");
  const now = new Date().toISOString();

  return {
    id: sessionId,
    username,
    userAgent: headersList.get("user-agent") || "Unknown",
    ipAddress: forwarded || realIp || "Unknown",
    createdAt: now,
    lastActivity: now,
    loginType,
    ...(rememberMe !== undefined && { rememberMe }),
  };
};

export const readSessionData = async (): Promise<
  Record<string, SessionData>
> => readSessionMeta();

export const readSessions = async (): Promise<Session> => readSessionMap();

export const createSession = async (
  sessionId: string,
  username: string,
  loginType: LoginType,
  rememberMe?: boolean,
): Promise<void> => {
  const sessionData = await _stamp(sessionId, username, loginType, rememberMe);

  await mutateSessions((store) => {
    store.data[sessionId] = sessionData;

    if (loginType === "pending-mfa") _sweepPendingMfa(store);
    else store.sessions[sessionId] = username;

    _sweepExpired(store);

    return true;
  });
};

export const isPendingMfaLive = (
  sessionData?: SessionData,
): sessionData is SessionData =>
  sessionData?.loginType === "pending-mfa" &&
  Date.now() - new Date(sessionData.createdAt).getTime() <
    MFA_PENDING_TTL_SECONDS * 1000;

const _sweepPendingMfa = (store: SessionStore): boolean => {
  let swept = false;

  for (const [id, sessionData] of Object.entries(store.data)) {
    if (sessionData.loginType !== "pending-mfa") continue;

    if (id in store.sessions) {
      delete store.sessions[id];
      swept = true;
    }

    if (!isPendingMfaLive(sessionData)) {
      delete store.data[id];
      swept = true;
    }
  }

  return swept;
};

const _sweepExpired = (store: SessionStore): void => {
  const now = Date.now();

  for (const [id, sessionData] of Object.entries(store.data)) {
    if (!isSessionExpired(sessionData, now)) continue;

    delete store.data[id];
    delete store.sessions[id];
  }
};

export const evictPendingMfa = async (): Promise<void> => {
  await mutateSessions((store) => (_sweepPendingMfa(store) ? true : null));
};

export const swapSession = async (
  oldSessionId: string,
  newSessionId: string,
  username: string,
  loginType: LoginType,
  rememberMe?: boolean,
): Promise<void> => {
  const sessionData = await _stamp(
    newSessionId,
    username,
    loginType,
    rememberMe,
  );

  await mutateSessions((store) => {
    delete store.data[oldSessionId];
    delete store.sessions[oldSessionId];

    store.data[newSessionId] = sessionData;
    store.sessions[newSessionId] = username;

    _sweepExpired(store);

    return true;
  });
};

export const updateSessionActivity = async (
  sessionId: string,
  now = Date.now(),
): Promise<boolean> => {
  const touched = await mutateSessions((store) => {
    const sessionData = store.data[sessionId];

    if (!store.sessions[sessionId] || !sessionData) return null;
    if (isSessionExpired(sessionData, now)) return null;
    if (!isActivityStale(sessionData, now)) return null;

    sessionData.lastActivity = new Date(now).toISOString();
    return true;
  });

  return touched === true;
};

export const removeSession = async (sessionId: string): Promise<boolean> => {
  const removed = await mutateSessions((store) => {
    delete store.data[sessionId];
    delete store.sessions[sessionId];
    return true;
  });

  return removed === true;
};

export const removeAllSessionsForUser = async (
  username: string,
  exceptSessionId?: string,
): Promise<boolean> => {
  const removed = await mutateSessions((store) => {
    const owned = [
      ...Object.entries(store.data).map(([id, sessionData]) => [id, sessionData.username]),
      ...Object.entries(store.sessions),
    ];
    const doomed = Array.from(
      new Set(
        owned
          .filter(([id, owner]) => owner === username && id !== exceptSessionId)
          .map(([id]) => id),
      ),
    );

    for (const sessionId of doomed) {
      delete store.data[sessionId];
      delete store.sessions[sessionId];
    }

    return true;
  });

  return removed === true;
};

export const clearAllSessions = async (): Promise<Result<null>> => {
  const cleared = await mutateSessions((store) => {
    store.sessions = {};
    store.data = {};
    return true;
  });

  if (!cleared) {
    return {
      success: false,
      error: "Failed to clear all sessions",
    };
  }

  return { success: true };
};

export const getSessionsForUser = async (
  username: string,
): Promise<SessionData[]> => {
  const sessions = await readSessionMeta();
  const now = Date.now();

  return Object.values(sessions).filter(
    (session) =>
      session.username === username && !isSessionExpired(session, now),
  );
};

export const getSessionId = async (): Promise<string> => {
  const cookieName = getSessionCookieName();
  return (await cookies()).get(cookieName)?.value || "";
};
