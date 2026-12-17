import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockCookies, resetAllMocks } from "../setup";
import { SESSION_DATA_FILE, SESSIONS_FILE, USERS_FILE } from "@/app/_consts/files";

const mockReadJsonFile = vi.fn();

vi.mock("@/app/_server/actions/file", () => ({
  readJsonFile: (...args: unknown[]) => mockReadJsonFile(...args),
  writeJsonFile: vi.fn(),
}));

import {
  readSessionData,
  readSessions,
} from "@/app/_server/actions/session/store";
import { getCurrentUserRecord } from "@/app/_server/actions/users/records";
import { GET as checkSession } from "@/app/api/auth/check-session/route";

const INHERITED_KEYS = [
  "constructor",
  "__proto__",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "__defineGetter__",
];

const files: Record<string, unknown> = {};

const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const presentCookie = (value: string) =>
  mockCookies.get.mockReturnValue({ value });

describe("session lookup only trusts real session ids", () => {
  beforeEach(() => {
    resetAllMocks();
    files[SESSIONS_FILE] = { "real-session": "alice" };
    files[SESSION_DATA_FILE] = {
      "real-session": { id: "real-session", username: "alice", loginType: "local" },
    };
    files[USERS_FILE] = [{ username: "alice", isAdmin: false }];
    mockReadJsonFile.mockImplementation(async (file: string) => files[file] ?? null);
  });

  it("still finds a real session", async () => {
    presentCookie("real-session");

    expect((await readSessions())["real-session"]).toBe("alice");
    expect((await readSessionData())["real-session"]?.username).toBe("alice");
    expect((await checkSession()).status).toBe(200);
    expect((await getCurrentUserRecord())?.username).toBe("alice");
  });

  it.each(INHERITED_KEYS)("does not treat %j as a session id", async (key) => {
    presentCookie(key);

    expect((await readSessions())[key]).toBeUndefined();
    expect((await readSessionData())[key]).toBeUndefined();
    expect((await checkSession()).status).toBe(401);
    expect(await getCurrentUserRecord()).toBeNull();
  });

  it("refuses a pending-mfa id that ended up in the session map", async () => {
    files[SESSIONS_FILE] = { "half-login": "alice" };
    files[SESSION_DATA_FILE] = {
      "half-login": {
        id: "half-login",
        username: "alice",
        loginType: "pending-mfa",
        createdAt: new Date().toISOString(),
      },
    };
    presentCookie("half-login");

    expect((await checkSession()).status).toBe(401);
    expect(await getCurrentUserRecord()).toBeNull();
  });

  it("refuses a session idle for longer than thirty days everywhere", async () => {
    files[SESSION_DATA_FILE] = {
      "real-session": {
        id: "real-session",
        username: "alice",
        loginType: "local",
        createdAt: ago(40 * DAY_MS),
        lastActivity: ago(31 * DAY_MS),
      },
    };
    presentCookie("real-session");

    expect((await checkSession()).status).toBe(401);
    expect(await getCurrentUserRecord()).toBeNull();
  });

  it("keeps a session created long ago that is still in use", async () => {
    files[SESSION_DATA_FILE] = {
      "real-session": {
        id: "real-session",
        username: "alice",
        loginType: "local",
        createdAt: ago(31 * DAY_MS),
        lastActivity: ago(60 * 1000),
      },
    };
    presentCookie("real-session");

    expect((await checkSession()).status).toBe(200);
    expect((await getCurrentUserRecord())?.username).toBe("alice");
  });

  it("falls back to createdAt when older metadata has no lastActivity", async () => {
    files[SESSION_DATA_FILE] = {
      "real-session": { id: "real-session", username: "alice", createdAt: ago(31 * DAY_MS) },
    };
    presentCookie("real-session");

    expect((await checkSession()).status).toBe(401);
    expect(await getCurrentUserRecord()).toBeNull();
  });

  it.each([
    ["no metadata", {}],
    ["metadata without dates", { "real-session": { id: "real-session", username: "alice" } }],
    ["unreadable dates", { "real-session": { id: "real-session", username: "alice", createdAt: "soon" } }],
  ])("still lets a legacy session with %s through", async (_, meta) => {
    files[SESSION_DATA_FILE] = meta;
    presentCookie("real-session");

    expect((await checkSession()).status).toBe(200);
    expect((await getCurrentUserRecord())?.username).toBe("alice");
  });

  it.each([
    ["a remembered login", { rememberMe: true, loginType: "local" }, true],
    ["an SSO login", { loginType: "sso" }, true],
    ["a browser-session login", { rememberMe: false, loginType: "local" }, false],
  ])("asks the proxy to stretch the cookie for %s once activity is due", async (_, extra, expected) => {
    files[SESSION_DATA_FILE] = {
      "real-session": {
        id: "real-session",
        username: "alice",
        createdAt: ago(2 * DAY_MS),
        lastActivity: ago(2 * DAY_MS),
        ...extra,
      },
    };
    presentCookie("real-session");

    const body = await (await checkSession()).json();

    expect(body.success).toBe(true);
    expect(body.refreshCookie === true).toBe(expected);
  });

  it("does not stretch the cookie inside the activity throttle", async () => {
    files[SESSION_DATA_FILE] = {
      "real-session": {
        id: "real-session",
        username: "alice",
        loginType: "local",
        rememberMe: true,
        createdAt: ago(2 * DAY_MS),
        lastActivity: ago(60 * 1000),
      },
    };
    presentCookie("real-session");

    expect((await (await checkSession()).json()).refreshCookie).toBeUndefined();
  });

  it("falls back to an empty store when a session file is not an object", async () => {
    files[SESSIONS_FILE] = ["alice"];
    files[SESSION_DATA_FILE] = null;
    presentCookie("0");

    expect(Object.keys(await readSessions())).toEqual([]);
    expect(Object.keys(await readSessionData())).toEqual([]);
    expect((await checkSession()).status).toBe(401);
  });
});
