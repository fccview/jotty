import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import path from "path";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";

const { home, root } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-shared-item-move-")));

  return { home: previous, root: process.cwd() };
});

vi.unmock("fs/promises");
vi.unmock("@/app/_utils/checklist-utils");

vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn().mockResolvedValue((key: string) => key),
}));

vi.mock("@/app/_server/actions/history/repo", () => ({
  commitNote: vi.fn().mockResolvedValue({ success: true }),
  commitCategoryRename: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/app/_server/actions/users", async (importOriginal) => {
  const bob = {
    username: "bob",
    isAdmin: false,
    fileRenameMode: "minimal",
    preferredDateFormat: "dd/mm/yyyy",
    preferredTimeFormat: "24-hours",
  };
  return {
    ...(await importOriginal<typeof import("@/app/_server/actions/users")>()),
    getCurrentUser: async () => bob,
    getUsername: async () => "bob",
    isAdmin: async () => false,
    canAccessAllContent: async () => false,
  };
});

import { moveNode } from "@/app/_server/actions/category/move";
import { dropMounts, mountsFor } from "@/app/_server/actions/share/mounts";
import { Modes } from "@/app/_types/enums";
import { DATA_DIR } from "@/app/_consts/files";
import { CATEGORY_INFO_FILE } from "@/app/_consts/sharing";
import { invalidatePath } from "@/app/_server/actions/lib/metadata-cache";

const FULL = { canRead: true, canEdit: true, canDelete: true, canCreate: true };
const OPTED_OUT = "77777777-7777-4777-8777-777777777777";
const INHERITED = "88888888-8888-4888-8888-888888888888";
const OWN = "99999999-9999-4999-8999-999999999999";

const dirOf = (owner: string, category = ""): string =>
  path.join(root, DATA_DIR, Modes.NOTES, owner, category);

const writeNote = (owner: string, category: string, name: string, uuid: string, extra: string[] = []) => {
  const dir = dirOf(owner, category);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${name}.md`),
    ["---", `uuid: ${uuid}`, `title: ${name}`, ...extra, "---", "body", ""].join("\n"),
  );
};

const shareFolder = (owner: string, category: string) => {
  const dir = dirOf(owner, category);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, CATEGORY_INFO_FILE),
    JSON.stringify({ uuid: "notes-recipes", sharing: { users: { bob: FULL }, inherit: true } }),
  );
};

const moveTo = (uuid: string, targetCategoryPath: string) => {
  const form = new FormData();
  form.append("mode", Modes.NOTES);
  form.append("activeType", "item");
  form.append("activeUuid", uuid);
  form.append("overType", "category");
  form.append("targetCategoryPath", targetCategoryPath);
  return moveNode(form);
};

afterAll(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(path.join(root, DATA_DIR), { recursive: true, force: true });
  invalidatePath(path.join(root, DATA_DIR));
  dropMounts(Modes.NOTES);

  shareFolder("alice", "Recipes");
  writeNote("alice", "Recipes", "secret", OPTED_OUT, ["sharedWith: none"]);
  writeNote("alice", "Recipes", "soup", INHERITED);
  writeNote("bob", "", "mine", OWN);
  mkdirSync(dirOf("bob", "Loot"), { recursive: true });
});

describe("Security: a folder grant cannot move an item that opted out", () => {
  it("refuses to move a private item out of a fully shared folder", async () => {
    const result = await moveTo(OPTED_OUT, "Loot");

    expect(result.error).toBeTruthy();
    expect(existsSync(path.join(dirOf("alice", "Recipes"), "secret.md"))).toBe(true);
    expect(existsSync(path.join(dirOf("bob", "Loot"), "secret.md"))).toBe(false);
  });

  it("refuses to move somebody else's item into your own folders", async () => {
    const result = await moveTo(INHERITED, "Loot");

    expect(result.error).toBe("requiredPermissions");
    expect(existsSync(path.join(dirOf("alice", "Recipes"), "soup.md"))).toBe(true);
    expect(existsSync(path.join(dirOf("bob", "Loot"), "soup.md"))).toBe(false);
  });

  it("still moves an item around inside the shared folder", async () => {
    mkdirSync(dirOf("alice", "Recipes/Winter"), { recursive: true });
    const [mount] = await mountsFor(Modes.NOTES, "bob");
    const result = await moveTo(INHERITED, `${mount.displayName}/Winter`);

    expect(result.error).toBeUndefined();
    expect(existsSync(path.join(dirOf("alice", "Recipes/Winter"), "soup.md"))).toBe(true);
  });

  it("still moves your own items around", async () => {
    const result = await moveTo(OWN, "Loot");

    expect(result.error).toBeUndefined();
    expect(existsSync(path.join(dirOf("bob", "Loot"), "mine.md"))).toBe(true);
  });
});
