import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import path from "path";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "fs";

const { home, root } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-name-holds-")));

  return { home: previous, root: process.cwd() };
});

const { viewer, sessions, dropSessions, ldap } = vi.hoisted(() => ({
  viewer: vi.fn(),
  sessions: vi.fn(),
  dropSessions: vi.fn(),
  ldap: vi.fn(),
}));

vi.unmock("fs/promises");

vi.mock("@/app/_server/actions/auth/ldap", () => ({ ldapLogin: ldap }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/log", () => ({ logUserEvent: vi.fn(), logAudit: vi.fn(), logAuthEvent: vi.fn() }));
vi.mock("@/app/_server/actions/relations/tracking", () => ({
  trackItemWrite: vi.fn(),
  trackItemDelete: vi.fn(),
  trackTreeDelete: vi.fn(),
  trackMove: vi.fn(),
}));
vi.mock("@/app/_server/actions/users/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/queries")>()),
  getCurrentUser: viewer,
}));
vi.mock("@/app/_server/actions/session/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/session/store")>()),
  getSessionId: sessions,
  removeAllSessionsForUser: dropSessions,
}));

import { revalidateTag } from "next/cache";
import { _deleteUserCore, _updateUserCore } from "@/app/_server/actions/users/core";
import { createUser, deleteAccount, getHeldNames, retryHeldName, updateProfile, updateUser } from "@/app/_server/actions/users/crud";
import { ensureUser } from "@/app/_server/actions/users/ensure-user";
import { heldNames, holdName, isOnHold, retryHold, settleHold, settleHolds } from "@/app/_server/actions/users/name-holds";
import { login, register } from "@/app/_server/actions/auth";
import { hashPassword } from "@/app/_server/actions/auth/password";
import { DATA_DIR, HELD_NAMES_FILE, NOTIFICATIONS_FILE, USERS_FILE } from "@/app/_consts/files";
import { CATEGORY_INFO_FILE } from "@/app/_consts/sharing";
import { Modes } from "@/app/_types/enums";
import { SsoRefusals } from "@/app/_consts/sso";
import { createFormData } from "../setup";

const PLAN = "11111111-1111-4111-8111-111111111111";
const ADMIN = { username: "alice", uuid: "a", passwordHash: "x", isAdmin: true, isSuperAdmin: true };
const WRITABLE = { canRead: true, canEdit: true, canDelete: false };

const folder = (owner: string, category = "Work") => path.join(root, DATA_DIR, Modes.NOTES, owner, category);
const note = (owner = "alice", category = "Work") => path.join(folder(owner, category), "plan.md");
const infoFile = () => path.join(folder("alice", "Shared"), CATEGORY_INFO_FILE);
const heldFile = () => path.join(root, HELD_NAMES_FILE);

const put = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const share = (who: string, file = note()) =>
  put(file, `---\nuuid: ${PLAN}\ntitle: Very private plan\nsharedWith: ${who}:rw, carol:r\n---\nbody\n`);

const users = () => JSON.parse(readFileSync(path.join(root, USERS_FILE), "utf-8"));
const names = () => users().map((user: { username: string }) => user.username);
const lockFolder = (dir: string) => chmodSync(dir, 0o500);
const openFolder = (dir: string) => existsSync(dir) && chmodSync(dir, 0o700);

const add = (username: string) =>
  createUser(createFormData({ username, password: "secret123", confirmPassword: "secret123", isAdmin: "false" }));

afterAll(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(path.join(root, DATA_DIR), { recursive: true, force: true });
  put(
    path.join(root, USERS_FILE),
    JSON.stringify([ADMIN, { username: "bob", uuid: "b", passwordHash: "x", isAdmin: false }]),
  );
  mkdirSync(path.join(root, DATA_DIR, Modes.CHECKLISTS), { recursive: true });
  viewer.mockReset().mockResolvedValue(ADMIN);
  vi.mocked(revalidateTag).mockReset();
  dropSessions.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  openFolder(folder("alice", ""));
  openFolder(folder("lost+found", ""));
  openFolder(folder("ghost", ""));
  openFolder(folder("alice"));
  openFolder(folder("alice", "Shared"));
});

describe("a deleted name that some share still lists", () => {
  const deleteStuck = async () => {
    share("bob");
    lockFolder(folder("alice"));
    return _deleteUserCore("bob");
  };

  it("goes through and holds the name, with owner and count only", async () => {
    const result = await deleteStuck();

    expect(result.success).toBe(true);
    expect(names()).toEqual(["alice"]);
    expect(await getHeldNames()).toEqual([
      { username: "bob", uuid: "b", since: expect.any(String), unread: false, files: false, left: [{ owner: "alice", count: 1 }] },
    ]);
    expect(readFileSync(heldFile(), "utf-8")).not.toMatch(/plan|private/i);
  });

  it("refuses it to a new account in any capitals, from the admin and from SSO", async () => {
    await deleteStuck();

    expect((await add("BOB")).success).toBe(false);
    expect((await add("BOB")).error).toContain("usernameOnHold");
    expect((await ensureUser("Bob", false)).refusal).toBe(SsoRefusals.ON_HOLD);
    expect(names()).toEqual(["alice"]);
  });

  it("lifts by itself once the file can be written", async () => {
    await deleteStuck();
    openFolder(folder("alice"));

    await settleHolds();

    expect(await heldNames()).toEqual([]);
    expect(readFileSync(note(), "utf-8")).toContain("sharedWith: carol:r\n");
    expect((await add("bob")).success).toBe(true);
  });

  it("lifts when somebody asks for the name after the fix", async () => {
    await deleteStuck();
    openFolder(folder("alice"));

    expect((await add("bob")).success).toBe(true);
    expect(readFileSync(note(), "utf-8")).not.toContain("bob");
  });

  it("lifts even where the pages cannot be revalidated", async () => {
    await deleteStuck();
    openFolder(folder("alice"));
    vi.mocked(revalidateTag).mockImplementation(() => {
      throw new Error("no request");
    });

    await settleHolds();

    expect(await heldNames()).toEqual([]);
  });

  it("lets the admin retry, and nobody else", async () => {
    await deleteStuck();

    expect((await retryHeldName("bob")).data).toEqual({ released: false });
    viewer.mockResolvedValue({ username: "carol", isAdmin: false });
    expect((await retryHeldName("bob")).success).toBe(false);
    expect(await getHeldNames()).toEqual([]);

    viewer.mockResolvedValue(ADMIN);
    openFolder(folder("alice"));
    expect((await retryHeldName("bob")).data).toEqual({ released: true });
  });

  it("answers a public sign up the same for a held name and any other", async () => {
    await deleteStuck();
    const signUp = (username: string) =>
      register(createFormData({ username, password: "secret123", confirmPassword: "secret123" }));

    expect(await signUp("bob")).toEqual(await signUp("somebody"));
  });
});

describe("what counts as cleaned", () => {
  it("leaves no hold when every share was written", async () => {
    share("bob");

    await _deleteUserCore("bob");

    expect(await heldNames()).toEqual([]);
  });

  it("does not mind a data folder that was never made", async () => {
    rmSync(path.join(root, DATA_DIR, Modes.CHECKLISTS), { recursive: true });
    share("bob");

    await _deleteUserCore("bob");

    expect(await heldNames()).toEqual([]);
  });

  it("holds the name when a folder cannot be searched", async () => {
    share("bob");
    chmodSync(folder("alice"), 0o000);

    await _deleteUserCore("bob");

    expect((await heldNames()).map((hold) => hold.username)).toEqual(["bob"]);
  });

  it("holds the name when folder sharing that names it cannot be read", async () => {
    put(infoFile(), '{"sharing": {"users": {"bob": ');

    await _deleteUserCore("bob");

    expect((await heldNames())[0].left).toEqual([{ owner: "alice", count: 1 }]);
    expect(readFileSync(infoFile(), "utf-8")).toContain("bob");

    put(infoFile(), JSON.stringify({ sharing: { users: { bob: WRITABLE } } }));
    await settleHolds();

    expect(await heldNames()).toEqual([]);
    expect(readFileSync(infoFile(), "utf-8")).not.toContain("bob");
  });
});

describe("a renamed account with shares left on the old name", () => {
  const renameStuck = async () => {
    share("bob");
    lockFolder(folder("alice"));
    return _updateUserCore("bob", { username: "robert" });
  };

  it("goes through, holds the old name and moves the grant later", async () => {
    expect((await renameStuck()).success).toBe(true);
    expect(await heldNames()).toMatchObject([{ username: "bob", newName: "robert", uuid: "b" }]);
    expect((await add("bob")).success).toBe(false);

    openFolder(folder("alice"));
    await settleHolds();

    expect(readFileSync(note(), "utf-8")).toContain("robert:rw");
    expect(await heldNames()).toEqual([]);
  });

  it("follows the account through a second rename", async () => {
    await renameStuck();
    await _updateUserCore("robert", { username: "rob" });
    openFolder(folder("alice"));

    await settleHolds();

    expect(readFileSync(note(), "utf-8")).toMatch(/sharedWith: .*\brob:rw/);
    expect(await heldNames()).toEqual([]);
  });

  it("only removes the grant when the account was deleted afterwards", async () => {
    await renameStuck();
    await _deleteUserCore("robert");
    openFolder(folder("alice"));

    await settleHolds();

    expect(readFileSync(note(), "utf-8")).toContain("sharedWith: carol:r\n");
    expect(await heldNames()).toEqual([]);
  });

  it("lets the same account take its old name back, and nobody else", async () => {
    await renameStuck();

    expect((await _updateUserCore("alice", { username: "bob" })).success).toBe(false);
    expect((await _updateUserCore("robert", { username: "bob" })).success).toBe(true);
    expect((await heldNames()).map((hold) => hold.username)).not.toContain("bob");
  });
});

describe("a session that could not be ended", () => {
  it("holds a deleted name until it is", async () => {
    dropSessions.mockResolvedValue(false);

    expect((await _deleteUserCore("bob")).warning).toBe("nameOnHoldAfterDelete");
    expect(await heldNames()).toMatchObject([{ username: "bob", left: [], files: false, unread: false }]);
    expect((await add("bob")).success).toBe(false);
    expect((await ensureUser("Bob", false)).refusal).toBe(SsoRefusals.ON_HOLD);

    dropSessions.mockResolvedValue(true);

    expect((await add("bob")).success).toBe(true);
    expect(await heldNames()).toEqual([]);
  });

  it("holds the old name after a rename, and the account can go on", async () => {
    dropSessions.mockResolvedValue(false);

    expect((await _updateUserCore("bob", { username: "robert" })).success).toBe(true);
    expect(names()).toEqual(["alice", "robert"]);
    expect((await add("bob")).success).toBe(false);

    dropSessions.mockResolvedValue(true);
    await settleHolds();

    expect(await heldNames()).toEqual([]);
    expect(dropSessions).not.toHaveBeenCalledWith("robert");
  });

  it("is left alone when somebody has the name again", async () => {
    const hold = await holdName({ username: "bob", uuid: "b" });

    expect(await settleHold(hold)).toBe(true);
    expect(dropSessions).not.toHaveBeenCalled();
  });
});

describe("a hold file that cannot be read", () => {
  it("locks nobody out and is kept aside at the next write", async () => {
    put(heldFile(), "{ not json");

    expect(await isOnHold("bob")).toBe(false);
    expect(await retryHold("bob")).toBe(true);
    expect((await add("dave")).success).toBe(true);

    share("bob");
    await _deleteUserCore("bob");

    const aside = readdirSync(path.dirname(heldFile())).filter((name) => name.startsWith("held-names.json.broken"));
    expect(aside).toHaveLength(1);
    expect(readFileSync(path.join(path.dirname(heldFile()), aside[0]), "utf-8")).toBe("{ not json");
    expect(await heldNames()).toEqual([]);
  });
});

describe("names that are awkward to search for", () => {
  it.each(['bob "the" builder', "o'brien"])("finds every grant of %s", async (username) => {
    put(
      path.join(root, USERS_FILE),
      JSON.stringify([ADMIN, { username, uuid: "b", passwordHash: "x", isAdmin: false }]),
    );
    put(infoFile(), JSON.stringify({ sharing: { users: { [username]: WRITABLE } } }));
    put(note(), `---\nuuid: ${PLAN}\nsharedWith: '${username.replaceAll("'", "''")}:rw, carol:r'\n---\nbody\n`);

    await _deleteUserCore(username);

    expect(JSON.parse(readFileSync(infoFile(), "utf-8")).sharing.users).toEqual({});
    expect(readFileSync(note(), "utf-8")).toContain("sharedWith: carol:r\n");
    expect(await heldNames()).toEqual([]);
  });
});

describe("a hold that another pass lifted too early", () => {
  it("is put back when the cleanup then gets stuck", async () => {
    share("bob");
    const hold = await holdName({ username: "bob", uuid: "b" });
    await settleHolds();
    expect(await heldNames()).toEqual([]);

    put(path.join(root, USERS_FILE), JSON.stringify([ADMIN]));
    lockFolder(folder("alice"));
    await settleHold(hold);

    expect((await heldNames()).map((entry) => entry.username)).toEqual(["bob"]);
  });
});

describe("a folder nobody can read", () => {
  const shut = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o000);
  };

  it.each(["lost+found", "ghost"])("does not hold the name when %s belongs to no account", async (owner) => {
    shut(folder(owner, ""));

    await _deleteUserCore("bob");

    expect(await heldNames()).toEqual([]);
  });

  it("holds the name and says it could not look when an account owns it", async () => {
    shut(folder("alice", ""));

    await _deleteUserCore("bob");

    expect(await heldNames()).toMatchObject([{ username: "bob", left: [], unread: true }]);
  });
});

describe("signing in over LDAP while the name is held", () => {
  const signIn = (username: string) => login(createFormData({ username, password: "secret123" }));

  beforeEach(() => {
    vi.stubEnv("AUTH_MODE", "ldap");
    ldap.mockReset().mockImplementation(async (username: string) => ({ ok: true, username, isAdmin: false }));
  });

  afterEach(() => vi.unstubAllEnvs());

  const stuckBob = async () => {
    share("bob");
    lockFolder(folder("alice"));
    await _deleteUserCore("bob");
  };

  it.each(["bob", "BOB"])("tells %s the name is on hold and makes nothing", async (username) => {
    await stuckBob();

    const result = await signIn(username);

    expect(result).toEqual({ error: "ssoUsernameOnHold" });
    expect(names()).toEqual(["alice"]);
    expect(existsSync(folder(username, ""))).toBe(false);
  });

  it("lets the name in once the share is gone", async () => {
    await stuckBob();
    openFolder(folder("alice"));

    await expect(signIn("bob")).rejects.toThrow("REDIRECT:/");

    expect(names()).toEqual(["alice", "bob"]);
    expect(readFileSync(note(), "utf-8")).toContain("sharedWith: carol:r\n");
  });
});

describe("who is told that a name is on hold", () => {
  const holdCarl = async () => {
    share("carl");
    lockFolder(folder("alice"));
    await holdName({ username: "carl", uuid: "c" });
  };

  it("says taken to somebody renaming themself without being an admin", async () => {
    await holdCarl();
    viewer.mockResolvedValue({ username: "bob", isAdmin: false });

    const result = await updateProfile(createFormData({ newUsername: "carl" }));

    expect(result.error).toBe("usernameTaken");
  });

  it("points an admin at the list", async () => {
    await holdCarl();

    const result = await updateUser(
      createFormData({ username: "bob", newUsername: "carl", isAdmin: "false" }),
    );

    expect(result.error).toBe("usernameOnHold");
  });
});

describe("what is still stored under a deleted name", () => {
  const stored = {
    notes: () => path.join(folder("bob"), "old.md"),
    lists: () => path.join(root, DATA_DIR, Modes.CHECKLISTS, "bob", "Work", "todo.md"),
    keys: () => path.join(root, DATA_DIR, "encryption", "bob", "private.asc"),
    inbox: () => path.join(root, NOTIFICATIONS_FILE("bob")),
  };
  const fill = () => Object.values(stored).forEach((file) => put(file(), "bob's"));
  const jam = (file: string) => {
    lockFolder(path.dirname(file));
    return () => chmodSync(path.dirname(file), 0o755);
  };
  const byHand = () =>
    Object.values(stored).forEach((file) => rmSync(file(), { recursive: true, force: true }));

  const refusesThenLetsIn = async () => {
    expect(await heldNames()).toMatchObject([{ username: "bob", files: true }]);
    await settleHolds();
    expect((await add("bob")).success).toBe(false);

    byHand();

    expect((await add("bob")).success).toBe(true);
  };

  const opened: (() => void)[] = [];
  afterEach(() => opened.splice(0).forEach((open) => open()));

  it("holds the name while a note folder cannot be read", async () => {
    fill();
    chmodSync(folder("bob", ""), 0o000);
    opened.push(() => existsSync(folder("bob", "")) && chmodSync(folder("bob", ""), 0o755));

    const result = await _deleteUserCore("bob");
    opened.splice(0).forEach((open) => open());

    expect(result.warning).toBeTruthy();
    await refusesThenLetsIn();
  });

  it("holds the name while a note folder can be read but not deleted", async () => {
    fill();
    opened.push(jam(stored.notes()));

    const result = await _deleteUserCore("bob");

    expect(result.warning).toBe("nameOnHoldAfterDelete");
    expect(existsSync(stored.lists())).toBe(false);
    expect(existsSync(stored.keys())).toBe(false);
    expect(existsSync(stored.inbox())).toBe(false);
    opened.splice(0).forEach((open) => open());
    await refusesThenLetsIn();
  });

  it("still removes notes and keys when the list folder cannot be deleted", async () => {
    fill();
    opened.push(jam(stored.lists()));

    const result = await _deleteUserCore("bob");

    expect(result.warning).toBe("nameOnHoldAfterDelete");
    expect(existsSync(stored.notes())).toBe(false);
    expect(existsSync(stored.keys())).toBe(false);
    opened.splice(0).forEach((open) => open());
    await refusesThenLetsIn();
  });

  it("does not lift a hold set by hand while the files are there, and deletes none", async () => {
    put(path.join(root, USERS_FILE), JSON.stringify([ADMIN]));
    fill();
    await holdName({ username: "bob", uuid: "b" });

    await settleHolds();

    expect(Object.values(stored).every((file) => existsSync(file()))).toBe(true);
    await refusesThenLetsIn();
  });

  it("leaves no hold and no warning when everything goes", async () => {
    fill();

    const result = await _deleteUserCore("bob");

    expect(result).toEqual({ success: true, data: null });
    expect(await heldNames()).toEqual([]);
    expect((await add("bob")).success).toBe(true);
  });

  it("tells somebody deleting their own account that files stayed", async () => {
    put(
      path.join(root, USERS_FILE),
      JSON.stringify([ADMIN, { username: "bob", uuid: "b", passwordHash: await hashPassword("secret123"), isAdmin: false }]),
    );
    viewer.mockResolvedValue({ username: "bob", isAdmin: false });
    fill();
    opened.push(jam(stored.notes()));

    const result = await deleteAccount(createFormData({ confirmPassword: "secret123" }));

    expect(result).toEqual({ success: true, data: null, warning: "accountDeletedFilesLeft" });
  });

  const nowhere = () => path.join(root, "unplugged");
  const homes = {
    notes: () => path.dirname(folder("bob")),
    lists: () => path.dirname(path.dirname(stored.lists())),
    keys: () => path.dirname(stored.keys()),
    inbox: () => stored.inbox(),
  };
  const links = Object.keys(homes).flatMap((store) =>
    [0, 1].map((up) => ({ store: store as keyof typeof homes, up })),
  );

  it.each(links)("holds the name when $store is a link leading nowhere, $up up", async ({ store, up }) => {
    put(path.join(root, USERS_FILE), JSON.stringify([ADMIN]));
    const link = up ? path.dirname(homes[store]()) : homes[store]();
    mkdirSync(path.dirname(link), { recursive: true });
    rmSync(link, { recursive: true, force: true });
    symlinkSync(nowhere(), link);
    await holdName({ username: "bob", uuid: "b" });

    await settleHolds();

    expect(await heldNames()).toMatchObject([{ username: "bob", files: true }]);
    expect((await add("bob")).success).toBe(false);
  });

  it("lets go of a link that leads to an empty folder", async () => {
    put(path.join(root, USERS_FILE), JSON.stringify([ADMIN]));
    mkdirSync(nowhere(), { recursive: true });
    mkdirSync(path.dirname(homes.notes()), { recursive: true });
    rmSync(homes.notes(), { recursive: true, force: true });
    symlinkSync(nowhere(), homes.notes());
    await holdName({ username: "bob", uuid: "b" });

    await settleHolds();

    expect(await heldNames()).toEqual([]);
  });

  it("does not count an empty leftover folder", async () => {
    put(path.join(root, USERS_FILE), JSON.stringify([ADMIN]));
    mkdirSync(folder("bob", "Work"), { recursive: true });
    await holdName({ username: "bob", uuid: "b" });

    await settleHolds();

    expect(await heldNames()).toEqual([]);
  });

  it("lets a renamed name go although a folder of that name has files", async () => {
    put(path.join(root, USERS_FILE), JSON.stringify([ADMIN, { username: "rob", uuid: "b", isAdmin: false }]));
    put(stored.notes(), "rob's, seen under the old name");

    await settleHold(await holdName({ username: "bob", newName: "rob", uuid: "b" }));

    expect(await heldNames()).toEqual([]);
  });
});
