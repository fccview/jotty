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

  it("falls back to an empty store when a session file is not an object", async () => {
    files[SESSIONS_FILE] = ["alice"];
    files[SESSION_DATA_FILE] = null;
    presentCookie("0");

    expect(Object.keys(await readSessions())).toEqual([]);
    expect(Object.keys(await readSessionData())).toEqual([]);
    expect((await checkSession()).status).toBe(401);
  });
});
