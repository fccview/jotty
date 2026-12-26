import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";
import { createFormData, mockLock, mockUnlock, resetAllMocks } from "../setup";

const work = vi.hoisted(() => ({
  derived: 0,
  users: "[]",
  writes: 0,
  held: false,
  derivedHeld: 0,
  busy: 0,
  busiest: 0,
  meanwhile: undefined as (() => void) | undefined,
  stall: undefined as ((password: unknown) => Promise<void> | undefined) | undefined,
}));

vi.mock("crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("crypto")>();
  const scrypt = (...args: unknown[]) => {
    const done = args.pop() as (...rest: unknown[]) => void;
    work.derived += 1;
    if (work.held) work.derivedHeld += 1;
    work.busy += 1;
    work.busiest = Math.max(work.busiest, work.busy);
    work.meanwhile?.();
    work.meanwhile = undefined;
    return (real.scrypt as (...rest: unknown[]) => void)(...args, async (...outcome: unknown[]) => {
      await work.stall?.(args[0]);
      work.busy -= 1;
      done(...outcome);
    });
  };
  return { ...real, scrypt, default: { ...real, scrypt } };
});

vi.mock("@/app/_server/actions/session/store", () => ({
  isPendingMfaLive: vi.fn(),
  createSession: vi.fn(),
  readSessionData: vi.fn(),
  removeSession: vi.fn(),
  swapSession: vi.fn(),
}));

vi.mock("@/app/_server/actions/file", () => ({
  ensureCorDirsAndFiles: vi.fn(),
  ensureDir: vi.fn(),
  readJsonFile: vi.fn(async () => JSON.parse(work.users)),
  writeJsonFile: vi.fn(async (users: unknown) => {
    work.writes += 1;
    work.users = JSON.stringify(users);
  }),
}));

vi.mock("@/app/_server/actions/log", () => ({ logAuthEvent: vi.fn() }));
vi.mock("@/app/_server/actions/users", () => ({ getUsername: vi.fn(), hasUsers: vi.fn() }));
vi.mock("@/app/_server/actions/users/ensure-user", () => ({ ensureUser: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/auth/ldap", () => ({
  ldapLogin: vi.fn(async () => ({ ok: false, kind: "invalid_credentials" })),
}));
vi.mock("@/app/_server/actions/mfa/secret", () => ({
  decryptMfaSecret: vi.fn(),
  settleMfaSecret: vi.fn(),
  isKeyedMfaSecret: vi.fn(),
}));

import { login } from "@/app/_server/actions/auth";
import { GHOST_KEEP_MS, MAX_GHOSTS, ghostOf, haunt } from "@/app/_server/actions/auth/ghosts";
import { hashPassword } from "@/app/_server/actions/auth/password";
import { DAY_MS } from "@/app/_consts/logs";

const START = new Date("2026-01-01T00:00:00.000Z");

const attempt = (username: string, password = "wrong") => login(createFormData({ username, password }));

const seed = async (extra: Record<string, unknown> = {}) => {
  work.users = JSON.stringify([
    { username: "Alice", passwordHash: await hashPassword("right"), isAdmin: false, ...extra },
  ]);
  work.derived = 0;
};

const costOf = async (username: string) => {
  const before = { ...work };
  await attempt(username);
  return { derived: work.derived - before.derived, writes: work.writes - before.writes };
};

const sixTries = async (names: string[]) => {
  vi.setSystemTime(START);
  const answers = [];
  for (const name of names) {
    answers.push(await attempt(name));
    vi.setSystemTime(Date.now() + 1000);
  }
  vi.setSystemTime(Date.now() + 60_000);
  answers.push(await attempt(names[0]));
  return answers;
};

describe("login answers", () => {
  beforeEach(async () => {
    resetAllMocks();
    mockLock.mockResolvedValue(undefined);
    mockUnlock.mockResolvedValue(undefined);
    globalThis.__jottyGhosts = undefined;
    vi.useFakeTimers({ toFake: ["Date"], now: START });
    await seed();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each(["local", "ldap"])("are the same all the way through the lockout, %s", async (mode) => {
    if (mode === "ldap") vi.stubEnv("AUTH_MODE", "ldap");

    const known = await sixTries(["alice", "ALICE", "Alice", "alice", "aLice"]);
    const other = await sixTries(["nobody", "NOBODY", "Nobody", "nobody", "nObody"]);

    expect(other).toEqual(known);
    expect(known[0]).toMatchObject({ attemptsRemaining: 3, failedAttempts: 1 });
    expect(known[3]).toMatchObject({ error: "Too many failed attempts", waitSeconds: 10 });
    expect(known[5]).toMatchObject({ failedAttempts: 5, waitSeconds: 20 });
  });

  it("treat spaces around a name the same way", async () => {
    await attempt("alice");
    await attempt("nobody");

    expect(await attempt(" alice")).toEqual(await attempt(" nobody"));
    expect(await attempt("alice")).toEqual(await attempt("nobody"));
  });

  it("are the same with the protection switched off", async () => {
    vi.stubEnv("DISABLE_BRUTEFORCE_PROTECTION", "yes");

    for (let round = 0; round < 5; round += 1) {
      expect(await attempt("nobody")).toEqual(await attempt("alice"));
    }
    expect(await attempt("nobody")).toMatchObject({ error: "Invalid username or password" });
    expect(globalThis.__jottyGhosts?.size ?? 0).toBe(0);
  });

  it.each([
    ["a current hash", {}],
    ["no password", { passwordHash: "" }],
    ["an old hash", { passwordHash: createHash("sha256").update("right").digest("hex") }],
    ["an unreadable hash", { passwordHash: "scrypt$what" }],
  ])("take the same work for %s", async (_label, extra) => {
    await seed(extra);

    const known = await costOf("alice");

    expect(known).toEqual({ derived: 1, writes: 1 });
    expect(await costOf("nobody")).toEqual(known);
  });

  it("leave the accounts as they were for a name without one", async () => {
    const before = JSON.parse(work.users);
    await attempt("nobody");
    expect(JSON.parse(work.users)).toEqual(before);
  });

  it.each(["username", "password"])("are the same when the %s isn't text", async (field) => {
    const answerFor = (username: string) => {
      const form = createFormData({ username, password: "wrong" });
      form.set(field, new File([username], "note.txt"));
      return login(form).catch((error: Error) => error.message);
    };

    const known = await answerFor("alice");
    expect(known).toEqual({ error: field === "username" ? "usernameRequired" : "passwordRequired" });
    expect(await answerFor("nobody")).toEqual(known);
  });

  it("write nothing when there are no accounts yet", async () => {
    work.users = "[]";
    expect(await costOf("nobody")).toEqual({ derived: 1, writes: 0 });
  });

  it("still let the right password in", async () => {
    await attempt("alice");
    await expect(attempt("alice", "right")).rejects.toThrow("REDIRECT:/");
    expect(JSON.parse(work.users)[0].failedLoginAttempts).toBe(0);
  });
});

describe("sign ins at the same time", () => {
  const crowd = (names: string[]) => Promise.all(names.map((name) => attempt(name)));

  beforeEach(async () => {
    resetAllMocks();
    mockLock.mockImplementation(async () => {
      work.held = true;
    });
    mockUnlock.mockImplementation(async () => {
      work.held = false;
    });
    globalThis.__jottyGhosts = undefined;
    await seed();
    Object.assign(work, { held: false, derivedHeld: 0, busiest: 0, meanwhile: undefined, stall: undefined });
  });

  it.each(["alice", "nobody"])("don't keep the users file waiting, %s", async (name) => {
    await attempt(name);
    expect(work).toMatchObject({ derived: 1, derivedHeld: 0 });
  });

  it("leave room for everything else", async () => {
    await crowd(Array.from({ length: 12 }, (_, index) => `guest-${index}`));
    expect(work.derived).toBe(12);
    expect(work.busiest).toBe(2);
  });

  it.each(["alice", "nobody"])("still count one by one, %s", async (name) => {
    const answers = await crowd(Array(6).fill(name));

    expect(answers.map((answer) => answer?.failedAttempts).sort()).toEqual([1, 2, 3, 4, undefined, undefined]);
    const refused = answers.filter((answer) => answer?.failedAttempts === undefined);
    expect(refused).toEqual(
      Array(2).fill(expect.objectContaining({ error: "Too many failed attempts", attemptsRemaining: 0 })),
    );
  });

  it("don't let the right password past a lockout reached in the meantime", async () => {
    let letGo = () => {};
    const lockout = new Promise<void>((resolve) => (letGo = resolve));
    const checked = new Promise<void>((resolve) => {
      work.stall = (password) => {
        if (password !== "right") return undefined;
        resolve();
        return lockout;
      };
    });

    const patient = attempt("alice", "right").catch((error: Error) => error.message);
    try {
      await checked;
      await crowd(Array(4).fill("alice"));
      expect(JSON.parse(work.users)[0].failedLoginAttempts).toBe(4);
    } finally {
      letGo();
      await patient;
    }

    expect(await patient).toMatchObject({ error: "Too many failed attempts", attemptsRemaining: 0 });
  });

  const holdBack = (...passwords: string[]) => {
    const held: { password: unknown; letGo: () => void }[] = [];
    work.stall = (password) =>
      passwords.includes(String(password))
        ? new Promise<void>((letGo) => held.push({ password, letGo }))
        : undefined;
    return {
      waiting: (count: number) => vi.waitFor(() => expect(held).toHaveLength(count), { timeout: 5000 }),
      release: (password?: string) => {
        if (!password) work.stall = undefined;
        held.filter((one) => !password || one.password === password).forEach(({ letGo }) => letGo());
      },
    };
  };

  it.each(["alice", "nobody"])("do no more work once the door is closed, %s", async (name) => {
    const until = new Date(Date.now() + 60_000).toISOString();
    const hold = holdBack("slow");
    const guests = ["guest-1", "guest-2"].map((guest) => attempt(guest, "slow"));
    try {
      await hold.waiting(2);
      const late = crowd([name, name, name]);
      await new Promise((resolve) => setTimeout(resolve, 50));

      work.users = JSON.stringify(
        JSON.parse(work.users).map((user: object) => ({
          ...user,
          failedLoginAttempts: 4,
          nextAllowedLoginAttempt: until,
        })),
      );
      haunt({ username: "nobody", failedLoginAttempts: 4, nextAllowedLoginAttempt: until });
      hold.release();

      expect(await late).toEqual(
        Array(3).fill(expect.objectContaining({ error: "Too many failed attempts", lockedUntil: until })),
      );
      expect(work.derived).toBe(2);
    } finally {
      hold.release();
      await Promise.all(guests);
    }
  });

  it("don't wait in line again for the second look", async () => {
    const changed = await hashPassword("changed");
    const hold = holdBack("slow", "right");
    const guests = [attempt("guest-1", "slow")];
    try {
      await hold.waiting(1);
      const answer = attempt("alice", "right");
      await hold.waiting(2);
      guests.push(attempt("guest-2", "slow"), attempt("guest-3", "slow"));

      work.users = JSON.stringify([{ username: "Alice", passwordHash: changed, isAdmin: false }]);
      hold.release("right");
      await hold.waiting(4);
      hold.release("right");

      const late = new Promise((resolve) => setTimeout(resolve, 3000, "still in line"));
      expect(await Promise.race([answer, late])).toMatchObject({ failedAttempts: 1 });
    } finally {
      hold.release();
      await Promise.all(guests);
    }
  });

  it("go by the password that is stored when it counts", async () => {
    const changed = await hashPassword("changed");
    work.meanwhile = () => {
      work.users = JSON.stringify([{ username: "Alice", passwordHash: changed, isAdmin: false }]);
    };
    expect(await attempt("alice", "right")).toMatchObject({ error: "Invalid username or password" });
    expect(JSON.parse(work.users)[0]).toMatchObject({ passwordHash: changed, failedLoginAttempts: 1 });
  });
});

describe("what is kept for names without an account", () => {
  const strike = (name: string, failedLoginAttempts = 1, nextAllowedLoginAttempt?: string) =>
    haunt({ ...ghostOf(name), failedLoginAttempts, nextAllowedLoginAttempt });

  beforeEach(() => {
    globalThis.__jottyGhosts = undefined;
    vi.useFakeTimers({ toFake: ["Date"], now: START });
  });

  afterEach(() => vi.useRealTimers());

  it("never grows past the limit, and drops the oldest first", () => {
    for (let index = 0; index <= MAX_GHOSTS; index += 1) strike(`name-${index}`);

    expect(globalThis.__jottyGhosts?.size).toBe(MAX_GHOSTS);
    expect(ghostOf("name-0").failedLoginAttempts).toBe(0);
    expect(ghostOf(`name-${MAX_GHOSTS}`).failedLoginAttempts).toBe(1);
  });

  it("doesn't hold on to the name itself", () => {
    strike("n".repeat(100_000));
    expect(Array.from(globalThis.__jottyGhosts!.keys())[0].length).toBeLessThan(100);
  });

  it("goes away after a while, but never before the wait is over", () => {
    const lateUnlock = new Date(START.getTime() + GHOST_KEEP_MS + DAY_MS).toISOString();
    strike("quiet");
    strike("locked", 20, lateUnlock);

    vi.setSystemTime(START.getTime() + GHOST_KEEP_MS + 1);
    expect(ghostOf("quiet").failedLoginAttempts).toBe(0);
    expect(ghostOf("locked").failedLoginAttempts).toBe(20);

    strike("fresh");
    expect(globalThis.__jottyGhosts?.size).toBe(2);
  });
});
