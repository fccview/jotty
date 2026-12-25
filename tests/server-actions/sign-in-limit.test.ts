import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import speakeasy from "speakeasy";
import type { SignInLimit } from "@/app/_types";
import { createFormData, mockCookies, mockLock, mockUnlock, resetAllMocks } from "../setup";

vi.unmock("speakeasy");

const HOME = "203.0.113.7";
const OFFICE = "198.51.100.1";
const MINUTE_MS = 60 * 1000;
const START = new Date("2026-01-01T00:00:00.000Z");

const here = vi.hoisted(() => ({
  address: "",
  says: {} as Record<string, string>,
  limit: undefined as unknown,
  users: "[]",
  secret: "",
  hashed: 0,
}));

vi.mock("next/headers", () => ({
  cookies: () => mockCookies,
  headers: () => new Headers({ ...here.says, "x-jotty-connection": here.address }),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: { minutes: number }) => `${key}:${values?.minutes}`,
}));
vi.mock("@/app/_server/actions/config/stored-settings", () => ({
  storedSettings: async () => ({ signInLimit: here.limit }),
}));
vi.mock("@/app/_server/actions/session/store", () => ({
  isPendingMfaLive: () => true,
  createSession: vi.fn(),
  readSessionData: async () => ({ pending: { username: "alice" } }),
  removeSession: vi.fn(),
  swapSession: vi.fn(),
}));
vi.mock("@/app/_server/actions/file", () => ({
  ensureCorDirsAndFiles: vi.fn(),
  ensureDir: vi.fn(),
  readJsonFile: vi.fn(async () => JSON.parse(here.users)),
  writeJsonFile: vi.fn(async (users: unknown) => {
    here.users = JSON.stringify(users);
  }),
}));
const mockLogAuth = vi.hoisted(() => vi.fn());
vi.mock("@/app/_server/actions/log", () => ({ logAuthEvent: mockLogAuth }));
vi.mock("@/app/_server/actions/users", () => ({ getUsername: vi.fn(), hasUsers: vi.fn() }));
vi.mock("@/app/_server/actions/users/ensure-user", () => ({ ensureUser: vi.fn() }));
vi.mock("@/app/_server/actions/auth/ldap", () => ({
  ldapLogin: vi.fn(async () => ({ ok: false, kind: "invalid_credentials" })),
}));
vi.mock("@/app/_server/actions/mfa/secret", () => ({
  decryptMfaSecret: async () => here.secret,
  settleMfaSecret: vi.fn(),
  isKeyedMfaSecret: vi.fn(),
}));
vi.mock("@/app/_server/actions/auth/password", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_server/actions/auth/password")>();
  return {
    ...real,
    needsRehash: () => false,
    verifyUnhurried: async (password: string, stored?: string) => {
      here.hashed += 1;
      await Promise.resolve();
      return password === stored;
    },
  };
});

import { login, verifyMfaLogin } from "@/app/_server/actions/auth";
import { MAX_DOORSTEPS, findDoor, knock, minutesOutside } from "@/app/_server/actions/auth/doorstep";
import { SIGN_IN_LIMIT_DEFAULTS } from "@/app/_consts/sign-in-limit";

const setLimit = (extra: Partial<SignInLimit> = {}) => {
  here.limit = { ...SIGN_IN_LIMIT_DEFAULTS, attempts: 5, windowMinutes: 10, waitMinutes: 3, ...extra };
};

const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE_MS);

let stranger = 0;
const fail = (times: number) =>
  Promise.all(Array.from({ length: times }, () => login(createFormData({ username: `nobody${stranger++}`, password: "x" }))));

const signIn = async () => {
  try {
    return (await login(createFormData({ username: "bob", password: "right" })))?.error;
  } catch (error) {
    return (error as Error).message;
  }
};

const HOME_PAGE = "REDIRECT:/";

describe("the sign in limit per address", () => {
  beforeEach(() => {
    resetAllMocks();
    mockLogAuth.mockReset();
    mockLock.mockResolvedValue(undefined);
    mockUnlock.mockResolvedValue(undefined);
    mockCookies.get.mockReturnValue({ value: "pending" });
    globalThis.__jottyDoorsteps = undefined;
    globalThis.__jottyGhosts = undefined;
    globalThis.__jottyStampsConnections = true;
    vi.useFakeTimers({ toFake: ["Date"], now: START });
    here.address = HOME;
    here.says = {};
    here.hashed = 0;
    here.secret = speakeasy.generateSecret().base32;
    here.users = JSON.stringify([
      { username: "bob", passwordHash: "right", isAdmin: false },
      { username: "alice", passwordHash: "right", isAdmin: false, mfaEnabled: true, mfaSecret: "kept" },
    ]);
    setLimit();
  });

  afterEach(() => {
    globalThis.__jottyStampsConnections = undefined;
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("lets an address wait after too many failures, right password included, and only that one", async () => {
    await fail(4);
    expect(await signIn()).toBe(HOME_PAGE);
    await fail(1);
    expect(await signIn()).toBe("addressLocked:3");
    expect(mockLogAuth.mock.calls.filter(([, , , why]) => why?.includes(HOME))).toHaveLength(1);

    here.address = OFFICE;
    expect(await signIn()).toBe(HOME_PAGE);
  });

  describe("with somebody else's address typed in", () => {
    const PROXY = "172.18.0.2";
    const OUTER_PROXY = "172.18.0.3";
    const INSIDER = "192.168.1.20";
    const standAt = (address: string, forwarded = "", named = "") => {
      here.address = address;
      here.says = { "x-forwarded-for": forwarded, "cf-connecting-ip": named };
    };
    const trust = (addressHeader: string) => setLimit({ addressHeader });

    it.each<[string, string, [string, string?, string?], [string, string?, string?]]>([
      ["straight to Jotty", "", [INSIDER, HOME], [PROXY, HOME]],
      ["through the proxy", "", [PROXY, `${HOME}, ${INSIDER}`], [PROXY, HOME]],
      ["through two proxies", "", [PROXY, `${HOME}, ${INSIDER}, ${OUTER_PROXY}`], [PROXY, `${HOME}, ${OUTER_PROXY}`]],
      ["from outside through the proxy", "", [PROXY, `${HOME}, ${OFFICE}`], [PROXY, HOME]],
      ["from outside in the named header", "cf-connecting-ip", [OFFICE, "", HOME], [PROXY, "", HOME]],
      ["from inside in the named header", "cf-connecting-ip", [INSIDER, "", HOME], [PROXY, "", HOME]],
      ["through the proxy into a named list", "x-forwarded-for", [PROXY, `${HOME}, ${INSIDER}`], [PROXY, HOME]],
    ])("%s, only their own door shuts", async (_way, header, prankster, owner) => {
      trust(header);
      standAt(...prankster);
      await fail(5);
      expect(await signIn()).toBe("addressLocked:3");
      standAt(...owner);
      expect(await signIn()).toBe(HOME_PAGE);
      await fail(5);
      expect(await signIn()).toBe("addressLocked:3");
    });

    it("still counts one visitor once, whatever they type in front", async () => {
      for (let typed = 0; typed < 5; typed++) {
        standAt(PROXY, `10.0.0.${typed}, 203.0.113.${typed}, 10.9.9.${typed}, ${OFFICE}`);
        await fail(1);
      }
      expect(await signIn()).toBe("addressLocked:3");
      expect((await findDoor()).address).toBe(OFFICE);
    });

    it("keeps one IPv6 home together when it connects by itself", async () => {
      for (let device = 1; device <= 5; device++) {
        standAt(`2001:db8:1:2::${device}`);
        await fail(1);
      }
      expect(await signIn()).toBe("addressLocked:3");
    });

    it("doesn't remember a list without end", async () => {
      standAt(PROXY, `${HOME}, ${Array(500).fill(INSIDER).join(", ")}`);
      await fail(1);
      expect(Array.from(globalThis.__jottyDoorsteps!.keys())[0].length).toBeLessThan(500);
    });
  });

  it("opens again by itself after the wait, with a clean count", async () => {
    await fail(5);
    later(2);
    expect(await signIn()).toBe("addressLocked:1");
    later(1);
    await fail(4);
    expect(await signIn()).toBe(HOME_PAGE);
  });

  it("forgets old failures", async () => {
    await fail(4);
    later(10);
    await fail(4);
    expect(await signIn()).toBe(HOME_PAGE);
  });

  it("never counts people who get in", async () => {
    for (let visit = 0; visit < 20; visit += 1) expect(await signIn()).toBe(HOME_PAGE);
  });

  it("answers a crowd that arrives at once no more often than the limit", async () => {
    const answers = await fail(60);
    expect(answers.filter((answer) => answer?.error === "addressLocked:3")).toHaveLength(55);
    expect(here.hashed).toBeLessThan(60);
  });

  it("counts wrong codes and refuses a right one while it waits", async () => {
    setLimit({ attempts: 2 });
    const wrong = () => verifyMfaLogin(createFormData({ code: "nope" }));
    await wrong();
    await wrong();

    const code = speakeasy.totp({ secret: here.secret, encoding: "base32" });
    expect(await verifyMfaLogin(createFormData({ code }))).toEqual({ error: "addressLocked:3" });
  });

  it("counts LDAP sign ins as well", async () => {
    vi.stubEnv("AUTH_MODE", "ldap");
    await fail(5);
    expect(await fail(1)).toEqual([{ error: "addressLocked:3" }]);
  });

  it("leaves everybody alone when it can't tell addresses apart", async () => {
    here.address = "172.18.0.2";
    await fail(20);
    expect(await signIn()).toBe(HOME_PAGE);
  });

  it.each([
    ["the admin turns it off", () => setLimit({ enabled: "no" })],
    ["the environment turns it off", () => vi.stubEnv("DISABLE_BRUTEFORCE_PROTECTION", "yes")],
  ])("lets people back in at once when %s", async (_how, turnOff) => {
    await fail(5);
    expect(await signIn()).toBe("addressLocked:3");
    turnOff();
    expect(await signIn()).toBe(HOME_PAGE);
  });

  it.each([undefined, { attempts: "lots", waitMinutes: -1 }])("falls back to the defaults for %o", async (limit) => {
    here.limit = limit;
    expect((await findDoor()).limit).toEqual(SIGN_IN_LIMIT_DEFAULTS);
    await fail(99);
    expect(await signIn()).toBe(HOME_PAGE);
    await fail(1);
    expect(await signIn()).toBe("addressLocked:15");
  });

  it("remembers a limited number of addresses, the newest ones", async () => {
    const door = { ...(await findDoor()), limit: { ...SIGN_IN_LIMIT_DEFAULTS, attempts: 1 } };
    const at = (index: number) => ({ ...door, address: `203.${index >> 16}.${(index >> 8) & 255}.${index & 255}` });
    for (let index = 0; index <= MAX_DOORSTEPS; index += 1) knock(at(index));

    expect(globalThis.__jottyDoorsteps?.size).toBe(MAX_DOORSTEPS);
    expect(minutesOutside(at(0))).toBe(0);
    expect(minutesOutside(at(MAX_DOORSTEPS))).toBe(15);
  });
});
