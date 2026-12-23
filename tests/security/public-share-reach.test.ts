import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import path from "path";
import { mkdirSync, rmSync, writeFileSync } from "fs";

const { home, root, getCurrentUser, adminPeek } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-public-reach-")));

  return { home: previous, root: process.cwd(), getCurrentUser: vi.fn(), adminPeek: vi.fn() };
});

vi.unmock("fs/promises");
vi.unmock("@/app/_utils/checklist-utils");

vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/lib/admin-peek", () => ({ adminPeek }));
vi.mock("@/app/_server/actions/users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users")>()),
  getCurrentUser,
  canAccessAllContent: async () => adminPeek(await getCurrentUser()),
}));

import { mayViewPublic } from "@/app/_server/actions/share/public-item";
import { invalidatePath } from "@/app/_server/actions/lib/metadata-cache";
import { ItemTypes, Modes } from "@/app/_types/enums";
import { DATA_DIR } from "@/app/_consts/files";
import { CATEGORY_INFO_FILE } from "@/app/_consts/sharing";

const OWNER = "alice";
const FOLDER = "Work";
const ITEM_UUID = "66666666-6666-4666-8666-666666666666";
const READ_ONLY = { canRead: true, canEdit: false, canDelete: false };
const NO_READ = { canRead: false, canEdit: true, canDelete: false };

const signIn = (username: string | null) =>
  getCurrentUser.mockResolvedValue(username ? { username, isAdmin: false } : null);

const folderOf = (mode: Modes): string => path.join(root, DATA_DIR, mode, OWNER, FOLDER);

const writeItem = (mode: Modes, sharedWith?: string) => {
  mkdirSync(folderOf(mode), { recursive: true });
  const grants = sharedWith ? [`sharedWith: ${sharedWith}`] : [];
  writeFileSync(
    path.join(folderOf(mode), "plans.md"),
    ["---", `uuid: ${ITEM_UUID}`, "title: Plans", ...grants, "---", "- [ ] milk", ""].join("\n"),
  );
};

const shareFolder = (mode: Modes, users: Record<string, typeof READ_ONLY>) => {
  mkdirSync(folderOf(mode), { recursive: true });
  writeFileSync(
    path.join(folderOf(mode), CATEGORY_INFO_FILE),
    JSON.stringify({ uuid: "work-uuid", sharing: { users, inherit: true } }),
  );
};

afterAll(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(path.join(root, DATA_DIR), { recursive: true, force: true });
  invalidatePath(path.join(root, DATA_DIR));
  adminPeek.mockResolvedValue(false);
  signIn(null);
});

describe.each([
  { type: ItemTypes.NOTE, mode: Modes.NOTES },
  { type: ItemTypes.CHECKLIST, mode: Modes.CHECKLISTS },
])("Security: who gets past the public $type page, checked on disk", ({ type, mode }) => {
  const mayView = () => mayViewPublic(ITEM_UUID, OWNER, type);

  it("lets in somebody the item is shared with", async () => {
    writeItem(mode, "bob:r");
    signIn("bob");

    expect(await mayView()).toBe(true);
  });

  it("lets in somebody holding the folder above it", async () => {
    writeItem(mode);
    shareFolder(mode, { bob: READ_ONLY });
    signIn("bob");

    expect(await mayView()).toBe(true);
  });

  it("refuses a grant that leaves reading out", async () => {
    writeItem(mode);
    shareFolder(mode, { bob: NO_READ });
    signIn("bob");

    expect(await mayView()).toBe(false);
  });

  it("refuses a stranger when the item is shared with somebody else", async () => {
    writeItem(mode, "bob:r");
    signIn("mallory");

    expect(await mayView()).toBe(false);
  });

  it("refuses the folder's recipient once the item opts out", async () => {
    writeItem(mode, "none");
    shareFolder(mode, { bob: READ_ONLY });
    signIn("bob");

    expect(await mayView()).toBe(false);
  });

  it("refuses a logged out visitor even when content admins see everything", async () => {
    writeItem(mode, "bob:r");
    adminPeek.mockResolvedValue(true);

    expect(await mayView()).toBe(false);
  });

  it("still lets the owner in", async () => {
    writeItem(mode, "none");
    signIn(OWNER);

    expect(await mayView()).toBe(true);
  });

  it("lets anybody in once it is public", async () => {
    writeItem(mode, "public:r");

    expect(await mayView()).toBe(true);
  });
});
