import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockCookies,
  mockFs,
  mockLock,
  mockUnlock,
  resetAllMocks,
  createFormData,
} from "../setup";

const mockReadJsonFile = vi.fn();
const mockWriteJsonFile = vi.fn();
const mockGetCurrentUser = vi.fn();
const mockLogAuthEvent = vi.fn();

vi.mock("@/app/_server/actions/file", () => ({
  readJsonFile: (...args: any[]) => mockReadJsonFile(...args),
  writeJsonFile: (...args: any[]) => mockWriteJsonFile(...args),
}));

vi.mock("@/app/_server/actions/users", () => ({
  getCurrentUser: (...args: any[]) => mockGetCurrentUser(...args),
}));

vi.mock("@/app/_server/actions/log", () => ({
  logAuthEvent: (...args: any[]) => mockLogAuthEvent(...args),
}));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));

vi.mock("next/headers", () => ({
  cookies: () => mockCookies,
  headers: () => ({
    get: (name: string) => {
      if (name === "user-agent") return "Test Browser";
      if (name === "x-forwarded-for") return "127.0.0.1";
      return null;
    },
  }),
}));

import {
  readSessionData,
  readSessions,
  createSession,
  removeSession,
  getSessionsForUser,
  getSessionId,
  removeAllSessionsForUser,
  clearAllSessions,
  evictPendingMfa,
  isPendingMfaLive,
  swapSession,
  updateSessionActivity,
} from "@/app/_server/actions/session/store";
import { SESSION_DATA_FILE, SESSIONS_FILE } from "@/app/_consts/files";
import {
  MFA_PENDING_TTL_SECONDS,
  SESSION_TOUCH_INTERVAL_SECONDS,
} from "@/app/_consts/sessions";
import {
  getMySessions,
  terminateSession,
  terminateAllOtherSessions,
} from "@/app/_server/actions/session";

describe("Session Actions", () => {
  beforeEach(() => {
    resetAllMocks();
    mockReadJsonFile.mockResolvedValue({});
    mockWriteJsonFile.mockResolvedValue(undefined);
    mockGetCurrentUser.mockResolvedValue({ username: "testuser" });
    mockLogAuthEvent.mockResolvedValue(undefined);
    mockCookies.get.mockReturnValue({ value: "session-123" });
    mockFs.writeFile.mockResolvedValue(undefined);
  });

  describe("readSessionData", () => {
    it("should return empty object when no sessions", async () => {
      mockReadJsonFile.mockResolvedValue(null);

      const result = await readSessionData();

      expect(result).toEqual({});
    });

    it("should return existing session data", async () => {
      const mockData = {
        "session-1": {
          id: "session-1",
          username: "testuser",
          userAgent: "Browser",
          ipAddress: "127.0.0.1",
          createdAt: "2024-01-01T00:00:00.000Z",
          lastActivity: "2024-01-01T00:00:00.000Z",
        },
      };
      mockReadJsonFile.mockResolvedValue(mockData);

      const result = await readSessionData();

      expect(result).toEqual(mockData);
    });
  });

  describe("readSessions", () => {
    it("should return empty object when no sessions", async () => {
      mockReadJsonFile.mockResolvedValue(null);

      const result = await readSessions();

      expect(result).toEqual({});
    });

    it("should return existing sessions", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-1": "user1",
        "session-2": "user2",
      });

      const result = await readSessions();

      expect(result).toEqual({
        "session-1": "user1",
        "session-2": "user2",
      });
    });
  });

  describe("createSession", () => {
    it("should create a new session", async () => {
      mockReadJsonFile.mockResolvedValue({});

      await createSession("new-session-id", "newuser", "local");

      expect(mockWriteJsonFile).toHaveBeenCalledTimes(2);
      expect(mockWriteJsonFile).toHaveBeenCalledWith(
        expect.objectContaining({ "new-session-id": "newuser" }),
        expect.any(String),
      );
    });
  });

  describe("pending MFA sessions", () => {
    const freshAt = () => new Date().toISOString();
    const staleAt = () =>
      new Date(Date.now() - (MFA_PENDING_TTL_SECONDS + 60) * 1000).toISOString();

    const pendingData = (id: string, createdAt: string) => ({
      id,
      username: "mfauser",
      createdAt,
      loginType: "pending-mfa",
    });

    const serveStore = (
      sessions: Record<string, string>,
      data: Record<string, unknown>,
    ) =>
      mockReadJsonFile.mockImplementation(async (file: string) =>
        file === SESSIONS_FILE ? sessions : file === SESSION_DATA_FILE ? data : {},
      );

    const writtenTo = (file: string) =>
      mockWriteJsonFile.mock.calls.find(([, target]) => target === file)?.[0];

    it("keeps a pending MFA session out of the active session map", async () => {
      serveStore({}, {});

      await createSession("pending-id", "mfauser", "pending-mfa");

      expect(writtenTo(SESSIONS_FILE)).not.toHaveProperty("pending-id");
      expect(writtenTo(SESSION_DATA_FILE)).toHaveProperty(
        "pending-id.loginType",
        "pending-mfa",
      );
    });

    it("sweeps leftover and expired pending sessions when a new one starts", async () => {
      serveStore(
        { "legacy-pending": "mfauser", "real-session": "mfauser" },
        {
          "legacy-pending": pendingData("legacy-pending", freshAt()),
          "stale-pending": pendingData("stale-pending", staleAt()),
          "real-session": { id: "real-session", username: "mfauser", loginType: "local" },
        },
      );

      await createSession("pending-id", "mfauser", "pending-mfa");

      expect(writtenTo(SESSIONS_FILE)).toEqual({ "real-session": "mfauser" });
      expect(Object.keys(writtenTo(SESSION_DATA_FILE)).sort()).toEqual([
        "legacy-pending",
        "pending-id",
        "real-session",
      ]);
    });

    it("evicts pending ids that an older version wrote into the session map", async () => {
      serveStore(
        { "legacy-pending": "mfauser", "real-session": "mfauser" },
        {
          "legacy-pending": pendingData("legacy-pending", staleAt()),
          "real-session": { id: "real-session", username: "mfauser", loginType: "local" },
        },
      );

      await evictPendingMfa();

      expect(writtenTo(SESSIONS_FILE)).toEqual({ "real-session": "mfauser" });
      expect(writtenTo(SESSION_DATA_FILE)).not.toHaveProperty("legacy-pending");
    });

    it("writes the revocation before dropping the metadata that marks it", async () => {
      serveStore(
        { "legacy-pending": "mfauser" },
        { "legacy-pending": pendingData("legacy-pending", staleAt()) },
      );

      await evictPendingMfa();

      expect(mockWriteJsonFile.mock.calls.map(([, file]) => file)).toEqual([
        SESSIONS_FILE,
        SESSION_DATA_FILE,
      ]);
    });

    it("leaves the session files alone when there is nothing to evict", async () => {
      serveStore(
        { "real-session": "mfauser" },
        { "real-session": { id: "real-session", username: "mfauser", loginType: "local" } },
      );

      await evictPendingMfa();

      expect(mockWriteJsonFile).not.toHaveBeenCalled();
    });

    it("only treats unexpired pending MFA sessions as live", () => {
      expect(isPendingMfaLive(pendingData("a", freshAt()) as any)).toBe(true);
      expect(isPendingMfaLive(pendingData("b", staleAt()) as any)).toBe(false);
      expect(
        isPendingMfaLive({ ...pendingData("c", freshAt()), loginType: "local" } as any),
      ).toBe(false);
      expect(isPendingMfaLive(undefined)).toBe(false);
    });
  });

  describe("session expiry", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

    const local = (id: string, createdAt: string, lastActivity?: string) => ({
      id,
      username: "testuser",
      createdAt,
      ...(lastActivity && { lastActivity }),
      loginType: "local",
    });

    const serveStore = (
      sessions: Record<string, string>,
      data: Record<string, unknown>,
    ) =>
      mockReadJsonFile.mockImplementation(async (file: string) =>
        file === SESSIONS_FILE ? sessions : file === SESSION_DATA_FILE ? data : {},
      );

    const writtenTo = (file: string) =>
      mockWriteJsonFile.mock.calls.find(([, target]) => target === file)?.[0];

    const ageingStore = () =>
      serveStore(
        { idle: "testuser", busy: "testuser", ancient: "testuser", bare: "testuser" },
        {
          idle: local("idle", ago(60 * DAY_MS), ago(31 * DAY_MS)),
          busy: local("busy", ago(60 * DAY_MS), ago(DAY_MS)),
          ancient: local("ancient", ago(31 * DAY_MS)),
        },
      );

    it("sweeps sessions idle past the max age when somebody logs in", async () => {
      ageingStore();

      await createSession("fresh", "testuser", "local");

      expect(Object.keys(writtenTo(SESSIONS_FILE)).sort()).toEqual(["bare", "busy", "fresh"]);
      expect(Object.keys(writtenTo(SESSION_DATA_FILE)).sort()).toEqual(["busy", "fresh"]);
    });

    it("sweeps expired sessions when an MFA login completes", async () => {
      ageingStore();

      await swapSession("pending", "fresh", "testuser", "local");

      expect(Object.keys(writtenTo(SESSIONS_FILE)).sort()).toEqual(["bare", "busy", "fresh"]);
    });

    it("hides expired sessions from the sessions list", async () => {
      ageingStore();

      const ids = (await getSessionsForUser("testuser")).map((session) => session.id);

      expect(ids).toEqual(["busy"]);
    });

    it("bumps lastActivity once the throttle interval has passed", async () => {
      const stale = ago((SESSION_TOUCH_INTERVAL_SECONDS + 60) * 1000);
      serveStore({ s: "testuser" }, { s: local("s", stale, stale) });

      expect(await updateSessionActivity("s")).toBe(true);
      expect(Date.parse(writtenTo(SESSION_DATA_FILE).s.lastActivity)).toBeGreaterThan(
        Date.parse(stale),
      );
    });

    it("leaves the files alone inside the throttle interval", async () => {
      const recent = ago(60 * 1000);
      serveStore({ s: "testuser" }, { s: local("s", recent, recent) });

      expect(await updateSessionActivity("s")).toBe(false);
      expect(mockWriteJsonFile).not.toHaveBeenCalled();
    });

    it("does not revive an expired session or one without metadata", async () => {
      serveStore(
        { old: "testuser", bare: "testuser" },
        { old: local("old", ago(60 * DAY_MS), ago(31 * DAY_MS)) },
      );

      expect(await updateSessionActivity("old")).toBe(false);
      expect(await updateSessionActivity("bare")).toBe(false);
      expect(mockWriteJsonFile).not.toHaveBeenCalled();
    });
  });

  describe("removeSession", () => {
    it("should remove a session", async () => {
      mockReadJsonFile
        .mockResolvedValueOnce({
          "session-1": {
            id: "session-1",
            username: "testuser",
          },
        })
        .mockResolvedValueOnce({ "session-1": "testuser" });

      await removeSession("session-1");

      expect(mockWriteJsonFile).toHaveBeenCalledTimes(2);
    });
  });

  describe("getSessionsForUser", () => {
    it("should return sessions for a specific user", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-1": { id: "session-1", username: "testuser" },
        "session-2": { id: "session-2", username: "otheruser" },
        "session-3": { id: "session-3", username: "testuser" },
      });

      const result = await getSessionsForUser("testuser");

      expect(result).toHaveLength(2);
      expect(result.every((s) => s.username === "testuser")).toBe(true);
    });

    it("should return empty array when user has no sessions", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-1": { id: "session-1", username: "otheruser" },
      });

      const result = await getSessionsForUser("testuser");

      expect(result).toEqual([]);
    });
  });

  describe("getSessionId", () => {
    it("should return session ID from cookie", async () => {
      mockCookies.get.mockReturnValue({ value: "my-session-123" });

      const result = await getSessionId();

      expect(result).toBe("my-session-123");
    });

    it("should return empty string when no cookie", async () => {
      mockCookies.get.mockReturnValue(undefined);

      const result = await getSessionId();

      expect(result).toBe("");
    });
  });

  describe("removeAllSessionsForUser", () => {
    it("should remove all sessions for a user", async () => {
      mockReadJsonFile
        .mockResolvedValueOnce({
          "session-1": { id: "session-1", username: "testuser" },
          "session-2": { id: "session-2", username: "testuser" },
          "session-3": { id: "session-3", username: "otheruser" },
        })
        .mockResolvedValueOnce({
          "session-1": "testuser",
          "session-2": "testuser",
          "session-3": "otheruser",
        });

      await removeAllSessionsForUser("testuser");

      expect(mockWriteJsonFile).toHaveBeenCalled();
    });

    it("also revokes a live session that lost its metadata", async () => {
      mockReadJsonFile.mockImplementation(async (file: string) =>
        file === SESSIONS_FILE
          ? { "orphan": "testuser", "kept": "otheruser" }
          : { "kept": { id: "kept", username: "otheruser", loginType: "local" } },
      );

      await removeAllSessionsForUser("testuser");

      const written = mockWriteJsonFile.mock.calls.find(([, file]) => file === SESSIONS_FILE)?.[0];
      expect(written).toEqual({ "kept": "otheruser" });
    });

    it("should keep excepted session when specified", async () => {
      mockReadJsonFile
        .mockResolvedValueOnce({
          "session-1": { id: "session-1", username: "testuser" },
          "session-2": { id: "session-2", username: "testuser" },
        })
        .mockResolvedValueOnce({
          "session-1": "testuser",
          "session-2": "testuser",
        });

      await removeAllSessionsForUser("testuser", "session-1");

      expect(mockWriteJsonFile).toHaveBeenCalled();
    });
  });

  describe("clearAllSessions", () => {
    it("should clear both session files", async () => {
      const result = await clearAllSessions();

      expect(result.success).toBe(true);
      expect(mockWriteJsonFile).toHaveBeenCalledTimes(2);
      expect(mockWriteJsonFile.mock.calls[0][0]).toEqual({});
      expect(mockWriteJsonFile.mock.calls[1][0]).toEqual({});
    });

    it("should handle errors", async () => {
      mockWriteJsonFile.mockRejectedValue(new Error("Write error"));

      const result = await clearAllSessions();

      expect(result.success).toBe(false);
      expect(result.error).toBe("Failed to clear all sessions");
    });
  });

  describe("session file locking", () => {
    it("should hold the lock across every mutation", async () => {
      await createSession("session-123", "testuser", "local");

      expect(mockLock).toHaveBeenCalledTimes(1);
      expect(mockUnlock).toHaveBeenCalledTimes(1);
      expect(mockWriteJsonFile).toHaveBeenCalledTimes(2);
    });

    it("should skip the write when the lock is unavailable", async () => {
      mockLock.mockRejectedValue(new Error("Locked"));

      await createSession("session-123", "testuser", "local");

      expect(mockWriteJsonFile).not.toHaveBeenCalled();
    });

    it("should release the lock when the mutation throws", async () => {
      mockWriteJsonFile.mockRejectedValue(new Error("Write error"));

      await removeSession("session-123");

      expect(mockUnlock).toHaveBeenCalledTimes(1);
    });
  });

  describe("terminateSession", () => {
    it("should return error when not authenticated", async () => {
      mockGetCurrentUser.mockResolvedValue(null);

      const formData = createFormData({ sessionId: "session-123" });

      const result = await terminateSession(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Not authenticated");
    });

    it("should return error when session ID not provided", async () => {
      const formData = createFormData({});

      const result = await terminateSession(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Session ID is required");
    });

    it("should terminate session successfully", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-to-terminate": {
          id: "session-to-terminate",
          username: "testuser",
        },
      });

      const formData = createFormData({ sessionId: "session-to-terminate" });

      const result = await terminateSession(formData);

      expect(result.success).toBe(true);
      expect(mockLogAuthEvent).toHaveBeenCalledWith(
        "session_terminated",
        "testuser",
        true,
      );
    });
  });

  describe("getMySessions", () => {
    it("should refuse without a session", async () => {
      mockGetCurrentUser.mockResolvedValue(null);

      expect(await getMySessions()).toBeNull();
    });

    it("should only list the caller's sessions and flag the current one", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-123": { id: "session-123", username: "testuser" },
        "session-456": { id: "session-456", username: "testuser" },
        "session-789": { id: "session-789", username: "victim" },
      });

      const result = await getMySessions();

      expect(result?.map((s) => [s.id, s.isCurrent])).toEqual([
        ["session-123", true],
        ["session-456", false],
      ]);
    });
  });

  describe("terminateAllOtherSessions", () => {
    it("should return error when not authenticated", async () => {
      mockGetCurrentUser.mockResolvedValue(null);

      const result = await terminateAllOtherSessions();

      expect(result.success).toBe(false);
      expect(result.error).toBe("Not authenticated");
    });

    it("should terminate all other sessions", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-123": { id: "session-123", username: "testuser" },
        "session-456": { id: "session-456", username: "testuser" },
      });
      mockCookies.get.mockReturnValue({ value: "session-123" });

      const result = await terminateAllOtherSessions();

      expect(result.success).toBe(true);
    });

    it("doesn't claim success when the list can't be written", async () => {
      mockReadJsonFile.mockResolvedValue({
        "session-123": { id: "session-123", username: "testuser" },
        "session-456": { id: "session-456", username: "testuser" },
      });
      mockWriteJsonFile.mockRejectedValue(Object.assign(new Error("full"), { code: "ENOSPC" }));

      expect(await terminateAllOtherSessions()).toEqual({ success: false, error: "sessionsNotEnded" });
      expect((await terminateSession(createFormData({ sessionId: "session-456" }))).success).toBe(false);
      expect(await removeAllSessionsForUser("testuser")).toBe(false);
    });
  });
});
