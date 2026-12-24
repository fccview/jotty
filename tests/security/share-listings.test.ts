import type { SanitisedUser } from "@/app/_types";
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import path from "path";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";

const { home, root, actor } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-share-names-")));

  return { home: previous, root: process.cwd(), actor: { username: "" } };
});

vi.unmock("fs/promises");

vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/log", () => ({ logAudit: vi.fn() }));
vi.mock("@/app/_server/actions/notifications/internal", () => ({ notifyUser: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/lib/admin-peek", () => ({ adminPeek: async () => false }));
vi.mock("@/app/_server/actions/users/records", () => ({
  findUserRecord: async (username: string) => ({ username }),
}));
vi.mock("@/app/_server/actions/users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users")>()),
  getCurrentUser: async () => ({ username: actor.username, isAdmin: false }),
  getUsername: async () => actor.username,
  canAccessAllContent: async () => false,
}));

import { globalShares, sharedForUser, sharesInvolving } from "@/app/_server/actions/share/queries";
import { listMounts } from "@/app/_server/actions/share/access";
import { mountedItems, mountsFor } from "@/app/_server/actions/share/mounts";
import {
  detachItem,
  leaveFolder,
  leaveItem,
  shareItem,
  unshareItem,
} from "@/app/_server/actions/share/operations";
import { invalidatePath } from "@/app/_server/actions/lib/metadata-cache";
import { DATA_DIR } from "@/app/_consts/files";
import { CATEGORY_INFO_FILE } from "@/app/_consts/sharing";
import { Modes } from "@/app/_types/enums";

const NAMES = ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"];
const READ = { canRead: true, canEdit: false, canDelete: false };
const FOLDER_UUID = "00000000-0000-4000-8000-0000000000f1";
const IN_FOLDER = "00000000-0000-4000-8000-000000000001";
const ON_ITS_OWN = "00000000-0000-4000-8000-000000000002";

const notes = path.join(root, DATA_DIR, Modes.NOTES);
const folder = path.join(notes, "alice", "Trips");
const infoFile = path.join(folder, CATEGORY_INFO_FILE);
const inFolder = path.join(folder, "plan.md");
const loose = path.join(notes, "alice", "solo.md");

const note = (file: string, uuid: string, extra = "") => {
  writeFileSync(file, `---\nuuid: ${uuid}\ntitle: T\n${extra}---\n\nbody`);
  invalidatePath(file);
};

const plant = (folderUsers: Record<string, unknown>, soloShares: string) => {
  rmSync(path.join(root, DATA_DIR), { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  mkdirSync(path.join(root, DATA_DIR, "users"), { recursive: true });
  writeFileSync(
    path.join(root, DATA_DIR, "users", "users.json"),
    JSON.stringify(["alice", "bob", "carol", ...NAMES].map((username) => ({ username }))),
  );
  mkdirSync(path.join(root, DATA_DIR, Modes.CHECKLISTS), { recursive: true });
  writeFileSync(
    infoFile,
    JSON.stringify({ uuid: FOLDER_UUID, sharing: { users: folderUsers, inherit: true } }),
  );
  invalidatePath(infoFile);
  note(inFolder, IN_FOLDER);
  note(loose, ON_ITS_OWN, `sharedWith: ${soloShares}\n`);
};

const onDisk = () => [infoFile, inFolder, loose].map((file) => readFileSync(file, "utf-8"));

const plainThroughout = (value: unknown): boolean => {
  if (!value || typeof value !== "object") return true;
  const proto = Object.getPrototypeOf(value);
  const plain = Array.isArray(value) || proto === Object.prototype;
  return plain && Object.values(value).every(plainThroughout);
};

const viewer = (username: string) => ({ username, isAdmin: false }) as SanitisedUser;

afterAll(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

describe("share listings", () => {
  beforeEach(() => plant({ bob: READ, "toString friend": READ }, "bob:r"));

  it.each(NAMES)("lists the right shares for name %#", async (name) => {
    actor.username = name;
    const before = onDisk();

    expect(await sharedForUser(name)).toEqual({ notes: [], checklists: [] });
    expect(await globalShares(viewer(name))).toEqual({ notes: {}, checklists: {} });
    expect(await sharesInvolving(name)).toEqual([]);
    expect(await listMounts(Modes.NOTES, name)).toEqual([]);
    for (const uuid of [IN_FOLDER, ON_ITS_OWN]) {
      expect(await leaveItem(Modes.NOTES, uuid)).toEqual({ success: false, error: "Not shared with you" });
    }
    expect(await leaveFolder(Modes.NOTES, "alice", FOLDER_UUID)).toEqual({
      success: false,
      error: "Not shared with you",
    });
    expect(onDisk()).toEqual(before);
  });

  it("lists what was really shared", async () => {
    plant({ bob: READ, constructor: READ }, "constructor:r, bob:r");
    actor.username = "constructor";

    const mine = await sharedForUser("constructor");
    const all = await globalShares(viewer("constructor"));

    expect(mine.notes.map((entry) => entry.uuid).sort()).toEqual([IN_FOLDER, ON_ITS_OWN]);
    expect(Object.keys(all.notes).sort()).toEqual(["bob", "constructor"]);
    expect(all.notes.bob).toHaveLength(2);
    expect(await leaveItem(Modes.NOTES, ON_ITS_OWN)).toEqual({ success: true, data: null });
  });

  it.each(NAMES)("leaves a note kept private alone for name %#", async (name) => {
    note(loose, ON_ITS_OWN, `tags: [${NAMES.join(", ")}]\nsharedWith: none\n`);
    actor.username = name;
    const before = onDisk();

    expect(await listMounts(Modes.NOTES, name)).toEqual([]);
    expect(await leaveItem(Modes.NOTES, ON_ITS_OWN)).toEqual({ success: false, error: "Not shared with you" });
    expect(onDisk()).toEqual(before);

    actor.username = "alice";
    for (const result of [
      await detachItem(Modes.NOTES, ON_ITS_OWN),
      await unshareItem(Modes.NOTES, ON_ITS_OWN, "nobody"),
    ]) {
      expect(result.success && plainThroughout(result)).toBe(true);
    }
  });

  it("keeps a private note out of a shared folder", async () => {
    plant({ constructor: READ }, "bob:r");
    note(inFolder, IN_FOLDER, "sharedWith: none\n");
    const [mount] = await mountsFor(Modes.NOTES, "constructor");
    const items = [{ uuid: IN_FOLDER, id: "plan", category: "Trips", sharedWith: "none" }];

    expect(await mountedItems(Modes.NOTES, "constructor", mount, items)).toEqual([]);
  });

  it("returns objects ready for the browser", async () => {
    actor.username = "alice";

    const results = [
      await globalShares(viewer("alice")),
      await detachItem(Modes.NOTES, ON_ITS_OWN),
      await unshareItem(Modes.NOTES, IN_FOLDER, "nobody"),
      await shareItem(Modes.NOTES, ON_ITS_OWN, "carol", READ),
      await unshareItem(Modes.NOTES, ON_ITS_OWN, "nobody"),
      await detachItem(Modes.NOTES, IN_FOLDER),
    ];

    expect(results.slice(1).every((result) => "success" in result && result.success)).toBe(true);
    results.forEach((result) => expect(plainThroughout(result)).toBe(true));
  });
});
