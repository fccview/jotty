import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import path from "path";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { NextRequest } from "next/server";

const { home, root, actor, git } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-header-writes-")));

  return {
    home: previous,
    root: process.cwd(),
    actor: { username: "alice", admin: false },
    git: { version: "" },
  };
});

vi.unmock("fs/promises");
vi.unmock("@/app/_utils/checklist-utils");

vi.mock("simple-git", () => ({
  simpleGit: () => ({
    raw: async () => "Home/plan.md\0",
    show: async () => git.version,
    log: async () => ({ latest: { date: "2024-01-01T00:00:00Z" } }),
  }),
}));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));

vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
  logContentEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/app/_server/actions/history/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/history/repo")>()),
  historyEnabled: async () => true,
  commitNote: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/app/_server/actions/notifications/internal", () => ({
  notifyUser: vi.fn(async () => ({ success: true })),
}));

vi.mock("@/app/_server/actions/export", () => ({
  exportWholeDataFolder: async () => ({ success: true }),
}));

vi.mock("@/app/_server/actions/users/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/queries")>()),
  getUsername: async () => actor.username,
  getCurrentUser: async () => ({ username: actor.username }),
}));

vi.mock("@/app/_server/actions/users/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/auth")>()),
  canAccessAllContent: async () => actor.admin,
}));

vi.mock("@/app/_server/actions/api/authenticate", () => ({
  authenticateApiKey: async (key: string) => (key ? { username: actor.username, isAdmin: false } : null),
}));

import { POST } from "@/app/api/notes/route";
import { PATCH, PUT } from "@/app/api/notes/[noteId]/route";
import { cloneNote, createNote, updateNote } from "@/app/_server/actions/note/crud";
import { spliceNote } from "@/app/_server/actions/note/splice";
import { updateList } from "@/app/_server/actions/checklist/crud";
import { moveNode } from "@/app/_server/actions/category/move";
import { restoreNoteVersion } from "@/app/_server/actions/history";
import { inheritItem, shareItem, unshareItem } from "@/app/_server/actions/share/operations";
import { renameGrants, revokeGrants } from "@/app/_server/actions/share/rename";
import { dropMounts } from "@/app/_server/actions/share/mounts";
import { updateTagsFromContent } from "@/app/_server/actions/tags";
import { invalidatePath } from "@/app/_server/actions/lib/metadata-cache";
import { pathUuid } from "@/app/_server/actions/lib/read-only";
import { extractYamlMetadata } from "@/app/_utils/yaml-metadata-utils";
import { grepFindFileByUuid } from "@/app/_utils/grep-utils";
import { locateItem } from "@/app/_server/actions/attachments/access";
import { canReachFile } from "@/app/_server/actions/share/access";
import { readFrontmatter, saveFrontmatter } from "@/app/_server/actions/frontmatter";
import { notifyUser } from "@/app/_server/actions/notifications/internal";
import { scanReminders } from "@/app/_server/actions/reminders/scanner";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { DATA_DIR, USERS_FILE } from "@/app/_consts/files";
import { CATEGORY_INFO_FILE } from "@/app/_consts/sharing";
import type { SanitisedUser } from "@/app/_types";

const PLAN = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const OTHER = "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3";
const LIST = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const STUBBORN = "frontmatterStubborn";
const LOOP = "loop: &x [*x]";
const SECOND = `---\nuuid: ${OTHER}\ntitle: Plan\nsharedWith: bob:rwd, public:r\n---`;
const TYPED = `---\n${LOOP}\n---\n${SECOND}\nhello`;

const at = (...parts: string[]) => path.join(root, DATA_DIR, ...parts);
const planPath = at(Modes.NOTES, "alice", "Home", "plan.md");
const listPath = at(Modes.CHECKLISTS, "alice", "Home", "shop.md");

const put = (filePath: string, content: string): string => {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
  return content;
};
const read = (filePath: string) => readFileSync(filePath, "utf-8");
const metaOf = (filePath: string) => extractYamlMetadata(read(filePath)).metadata;

const plan = (extra = "", body = "before", shared = "bob:rw") =>
  `---\nuuid: ${PLAN}\ntitle: Plan\ncreatedAt: 2024-01-01T00:00:00.000Z\n${extra ? `${extra}\n` : ""}sharedWith: ${shared}\n---\n${body}\n`;

const form = (fields: Record<string, string>) => {
  const formData = new FormData();
  Object.entries(fields).forEach(([key, value]) => formData.append(key, value));
  return formData;
};

const edit = (content: string, fields: Record<string, string> = {}) =>
  form({ uuid: PLAN, title: "Plan", content, ...fields });

const request = (url: string, method: string, body: object) =>
  new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { "x-api-key": "ck_test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const asked = () => ({ params: Promise.resolve({ noteId: PLAN }) });

const everyFile = (): string[] =>
  existsSync(at(Modes.NOTES))
    ? readdirSync(at(Modes.NOTES), { recursive: true }).map(String).filter((name) => name.endsWith(".md")).sort()
    : [];

afterAll(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  actor.username = "alice";
  actor.admin = false;
  rmSync(path.join(root, DATA_DIR), { recursive: true, force: true });
  invalidatePath(path.join(root, DATA_DIR));
  [Modes.NOTES, Modes.CHECKLISTS].forEach((mode) => dropMounts(mode));
  put(
    path.join(root, USERS_FILE),
    JSON.stringify([{ username: "alice" }, { username: "bob" }, { username: "carol" }]),
  );
});

describe("a typed header that can't be written back", () => {
  it("is refused on create, and leaves no file", async () => {
    const result = await createNote(form({ title: "Fresh", category: "Home", rawContent: TYPED }));

    expect(result.error).toBe(STUBBORN);
    expect(everyFile()).toEqual([]);
  });

  it("is refused on edit, and the file stays as it was", async () => {
    const before = put(planPath, plan());

    const result = await updateNote(edit(TYPED));

    expect(result.error).toBe(STUBBORN);
    expect(read(planPath)).toBe(before);
  });

  it("is refused for somebody with write access, and the shares stay as they were", async () => {
    const before = put(planPath, plan());
    actor.username = "bob";

    const result = await updateNote(edit(TYPED));

    expect(result.error).toBe(STUBBORN);
    expect(read(planPath)).toBe(before);
    expect(metaOf(planPath).sharedWith).toBe("bob:rw");
  });

  it("is refused by the API on create and update", async () => {
    const created = await POST(request("/api/notes", "POST", { title: "Fresh", content: TYPED, category: "Home" }));
    expect(created.status).toBe(400);
    expect((await created.json()).error).toBe(STUBBORN);
    expect(everyFile()).toEqual([]);

    const before = put(planPath, plan());
    const updated = await PUT(request(`/api/notes/${PLAN}`, "PUT", { content: TYPED }), asked());
    expect(updated.status).toBe(400);
    expect((await updated.json()).error).toBe(STUBBORN);
    expect(read(planPath)).toBe(before);
  });

  it("is refused when an old version brings it back", async () => {
    const before = put(planPath, plan());
    git.version = plan("", TYPED);

    const result = await restoreNoteVersion(PLAN, "alice", "abcdef1");

    expect(result).toMatchObject({ success: false, error: STUBBORN });
    expect(read(planPath)).toBe(before);
  });
});

describe("looking an item up by its uuid", () => {
  const claim = (uuid: string) => `---\n${LOOP}\n---\n---\nuuid: ${uuid}\ncreatedAt: '1970-01-02T00:00:00.000Z'\n---\nhello`;

  it("finds the right file by its uuid", async () => {
    put(planPath, plan("", "before", "none"));
    put(listPath, `---\nuuid: ${LIST}\ntitle: Shop\nchecklistType: simple\n---\n- [ ] milk\n`);
    actor.username = "bob";

    for (const uuid of [PLAN, LIST]) {
      await createNote(form({ title: "Fresh", category: "Uncategorized", rawContent: claim(uuid) }));
    }

    const liveFile = await grepFindFileByUuid(at(Modes.NOTES), PLAN);
    expect(liveFile?.filePath).toBe(planPath);
    expect(await canReachFile(Modes.NOTES, planPath, "alice", PermissionTypes.EDIT)).toBe(true);
    expect(await canReachFile(Modes.NOTES, planPath, "bob", PermissionTypes.READ)).toBe(false);
    expect((await locateItem(PLAN))?.owner).toBe("alice");
    expect((await locateItem(LIST))?.owner).toBe("alice");
  });
});

describe("a stored header that can't be written back", () => {
  const stubborn = (body = "before") => put(planPath, plan(LOOP, body));

  it("stays as it is when the note is saved", async () => {
    const before = stubborn(SECOND);

    expect((await updateNote(edit(`${SECOND}\nafter`))).error).toBe(STUBBORN);
    expect(read(planPath)).toBe(before);
  });

  it("can be saved again once somebody types a value that works", async () => {
    stubborn();

    expect((await updateNote(edit("---\nloop: fixed\n---\nafter"))).error).toBeUndefined();
    expect(metaOf(planPath)).toMatchObject({ uuid: PLAN, loop: "fixed", sharedWith: "bob:rw" });
  });

  it("isn't cloned into a note without a header", async () => {
    stubborn(SECOND);

    expect((await cloneNote(form({ uuid: PLAN, category: "Home" }))).error).toBeTruthy();
    expect(everyFile()).toEqual(["alice/Home/plan.md"]);
  });

  it("stays as it is when an edit changes the tags", async () => {
    const before = stubborn(`${SECOND}\nText`);

    const result = await spliceNote({ username: "alice" } as SanitisedUser, PLAN, (body) => ({ body: `${body}#fresh\n` }));

    expect(result.success).toBe(false);
    expect(read(planPath)).toBe(before);
  });

  it("travels along untouched when the note moves", async () => {
    const before = stubborn(SECOND);

    const result = await moveNode(
      form({ mode: Modes.NOTES, activeType: "item", activeUuid: PLAN, overType: "category", targetCategoryPath: "Work" }),
    );

    expect(result).toEqual({ success: true });
    expect(existsSync(planPath)).toBe(false);
    expect(read(at(Modes.NOTES, "alice", "Work", "plan.md"))).toBe(before);
  });

  it("stays as it is when a checklist is saved", async () => {
    const before = put(
      listPath,
      `---\nuuid: ${LIST}\ntitle: Shop\nchecklistType: simple\n${LOOP}\n---\n- [ ] milk\n`,
    );

    const result = await updateList(form({ uuid: LIST, title: "Shop", category: "Work" }));

    expect(result.error).toBeTruthy();
    expect(read(listPath)).toBe(before);
    expect(existsSync(at(Modes.CHECKLISTS, "alice", "Work", "shop.md"))).toBe(false);
  });

  it("stays as it is when shares are added or taken away", async () => {
    const before = stubborn(SECOND);
    const reads = { canRead: true, canEdit: false, canDelete: false };

    expect((await shareItem(Modes.NOTES, PLAN, "carol", reads)).success).toBe(false);
    expect((await unshareItem(Modes.NOTES, PLAN, "bob")).success).toBe(false);
    expect(read(planPath)).toBe(before);
  });
});

describe("repairing a stored header in the frontmatter editor", () => {
  it("shows the owner the text as it is on disk, and saves the fixed one", async () => {
    put(planPath, plan(LOOP, `${SECOND}\nkept`));

    const shown = await readFrontmatter(PLAN, ItemTypes.NOTE);
    expect(shown.data).toContain(LOOP);

    const saved = await saveFrontmatter(PLAN, ItemTypes.NOTE, shown.data!.replace(LOOP, "loop: fixed"));

    expect(saved).toEqual({ success: true, data: { uuid: PLAN } });
    expect(metaOf(planPath)).toMatchObject({ uuid: PLAN, loop: "fixed", sharedWith: "bob:rw" });
    expect(read(planPath)).toContain(`${SECOND}\nkept`);
  });

  it("repairs a header that is only too big", async () => {
    const levels = Array.from({ length: 6 }, (_, level) =>
      `a${level}: &a${level} [${Array(9).fill(level ? `*a${level - 1}` : "x").join(",")}]`,
    ).join("\n");
    put(planPath, plan(levels));

    const shown = await readFrontmatter(PLAN, ItemTypes.NOTE);
    expect(shown.data).toContain("a5: &a5");

    expect((await saveFrontmatter(PLAN, ItemTypes.NOTE, shown.data!.replace(levels, "a0: x"))).success).toBe(true);
    expect(metaOf(planPath)).toMatchObject({ uuid: PLAN, a0: "x" });
  });

  it("repairs a stubborn list of shares", async () => {
    put(planPath, plan("", "kept", "&x [*x]"));

    const saved = await saveFrontmatter(PLAN, ItemTypes.NOTE, `uuid: ${PLAN}\ntitle: Plan\nsharedWith: carol:r\n`);

    expect(saved.success).toBe(true);
    expect(metaOf(planPath).sharedWith).toBe("carol:r");
  });

  it("tells a newly added person, whatever their name is", async () => {
    put(path.join(root, USERS_FILE), JSON.stringify([{ username: "alice" }, { username: "constructor" }]));
    put(planPath, plan("", "kept", "&x [*x]"));

    await saveFrontmatter(PLAN, ItemTypes.NOTE, `uuid: ${PLAN}\ntitle: Plan\nsharedWith: constructor:r\n`);

    expect(vi.mocked(notifyUser).mock.calls.map((call) => call[0])).toContain("constructor");
  });

  it("doesn't show the raw text to somebody who isn't the owner", async () => {
    const before = put(planPath, plan(LOOP));
    actor.username = "bob";

    const shown = await readFrontmatter(PLAN, ItemTypes.NOTE);

    expect(shown).toMatchObject({ success: false, error: "frontmatterUnreadable" });
    expect(shown.data).toBeUndefined();
    expect(read(planPath)).toBe(before);
  });
});

describe("a due reminder on a board that can't be written", () => {
  const board = (extra: string) =>
    `---\nuuid: ${LIST}\ntitle: Shop\nchecklistType: kanban\n${extra}---\n- [ ] milk | status:todo | reminder:{"datetime":"2024-01-01T00:00:00.000Z"} | metadata:{"id":"card-1"}\n`;

  beforeEach(() => vi.mocked(notifyUser).mockClear());

  it("reminds once, not on every scan, and settles once the header is fixed", async () => {
    const before = put(listPath, board(`${LOOP}\n`));

    await scanReminders();
    await scanReminders();

    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(read(listPath)).toBe(before);

    put(listPath, board(""));
    await scanReminders();

    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(read(listPath)).toContain('"notified":true');
  });

  it("reminds again when somebody sets a new time", async () => {
    put(listPath, board(`${LOOP}\n`).replace("2024-01-01", "2024-02-01"));
    await scanReminders();
    put(listPath, board(`${LOOP}\n`).replace("2024-01-01", "2024-03-01"));
    await scanReminders();

    expect(notifyUser).toHaveBeenCalledTimes(2);
  });

  it("tries again only for whoever it couldn't reach", async () => {
    const sent = () => vi.mocked(notifyUser).mock.calls.map(([username]) => username);
    put(listPath, board(`sharedWith: bob:rw\n${LOOP}\n`).replace("2024-01-01", "2024-04-01"));
    vi.mocked(notifyUser).mockImplementationOnce(async () => ({ success: false }));

    await scanReminders();
    expect(sent().sort()).toEqual(["alice", "bob"]);
    const [missed] = sent();
    vi.mocked(notifyUser).mockClear();

    await scanReminders();
    await scanReminders();
    expect(sent()).toEqual([missed]);
  });

  it.each([
    ["changed", "2024-05-01", (text: string) => text.replace("2024-05-01", "2999-05-01")],
    ["removed", "2024-05-02", (text: string) => text.replace(/reminder:\{.*?\} \| /, "")],
  ])("reminds again when a time was %s and comes back", async (_label, day, edited) => {
    const due = board(`${LOOP}\n`).replace("2024-01-01", day);
    expect(edited(due)).not.toBe(due);

    for (const text of [due, edited(due), due, due]) {
      put(listPath, text);
      await scanReminders();
    }

    expect(notifyUser).toHaveBeenCalledTimes(2);
  });

  it("stays quiet about an archived card that comes back with the same time", async () => {
    const due = board(`${LOOP}\n`).replace("2024-01-01", "2024-06-01");

    for (const text of [due, due.replace('"id":"card-1"', '"id":"card-1","isArchived":true'), due]) {
      put(listPath, text);
      await scanReminders();
    }

    expect(notifyUser).toHaveBeenCalledTimes(1);
  });

  describe("on an ordinary board, with one inbox out of order", () => {
    const shared = board("sharedWith: bob:rw\n");
    const sent = () => vi.mocked(notifyUser).mock.calls.map(([username]) => username);

    const firstRound = async (day: string) => {
      put(listPath, shared.replace("2024-01-01", day));
      vi.mocked(notifyUser).mockImplementation(async (username) => ({ success: username !== "bob" }));
      await scanReminders();
      expect(sent().sort()).toEqual(["alice", "bob"]);
      expect(read(listPath)).toContain('"notified":true');
      vi.mocked(notifyUser).mockClear();
      return read(listPath);
    };

    afterEach(() => vi.mocked(notifyUser).mockImplementation(async () => ({ success: true })));

    it("tries that one again until it works, and nobody else", async () => {
      const saved = await firstRound("2024-07-01");
      await scanReminders();
      expect(sent()).toEqual(["bob"]);

      vi.mocked(notifyUser).mockImplementation(async () => ({ success: true }));
      await scanReminders();
      await scanReminders();

      expect(sent()).toEqual(["bob", "bob"]);
      expect(read(listPath)).toBe(saved);
    });

    it.each([
      ["the reminder is gone", "2024-07-02", (text: string) => text.replace(/reminder:\{.*?\} \| /, "")],
      ["the board isn't shared any more", "2024-07-03", (text: string) => text.replace(/sharedWith: .*\n/, "")],
      ["the card is archived", "2024-07-04", (text: string) => text.replace(/metadata:\{/, 'metadata:{"isArchived":true,')],
    ])("lets it go when %s", async (_label, day, edited) => {
      const saved = await firstRound(day);
      expect(edited(saved)).not.toBe(saved);
      put(listPath, edited(saved));

      await scanReminders();

      expect(sent()).toEqual([]);
    });

    it("rings for everybody when the same time is set again", async () => {
      const saved = await firstRound("2024-07-07");
      await scanReminders();
      expect(sent()).toEqual(["bob"]);
      vi.mocked(notifyUser).mockClear();

      put(listPath, saved.replace(',"notified":true', ""));
      await scanReminders();
      await scanReminders();

      expect(sent().sort()).toEqual(["alice", "bob", "bob"]);
    });

    it("doesn't ring for somebody who joined after it was sent", async () => {
      const saved = await firstRound("2024-07-06");
      put(listPath, saved.replace("bob:rw", "bob:rw, carol:r"));

      await scanReminders();

      expect(sent()).toEqual(["bob"]);
    });

    it("leaves a reminder alone that was marked as sent by somebody else", async () => {
      const future = shared.replace("2024-01-01", "2999-07-05");
      put(listPath, future);
      await scanReminders();
      put(listPath, future.replace("2999-07-05T00:00:00.000Z\"", '2024-07-05T00:00:00.000Z","notified":true'));
      await scanReminders();

      expect(sent()).toEqual([]);
    });
  });

  it("says which time it rings for", async () => {
    put(listPath, board("").replace("2024-01-01", "2024-07-08"));
    vi.mocked(notifyUser).mockClear();
    await scanReminders();

    expect(vi.mocked(notifyUser).mock.calls[0][1].data?.remindAt).toBe("2024-07-08T00:00:00.000Z");
  });

  it("reminds once and writes it down on an ordinary board", async () => {
    put(listPath, board(""));

    await scanReminders();
    await scanReminders();

    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(read(listPath)).toContain('"notified":true');
  });
});

describe("one file that can't be written, among others that can", () => {
  const good = at(Modes.NOTES, "alice", "Home", "zebra.md");
  const early = at(Modes.NOTES, "alice", "Home", "apple.md");
  const neighbour = (uuid: string) => `---\nuuid: ${uuid}\ntitle: Zebra\nsharedWith: bob:rw\n---\nText #fresh\n`;

  const seed = () => {
    put(early, neighbour(OTHER));
    put(good, neighbour(LIST));
    return put(planPath, plan(LOOP, `${SECOND}\nText #fresh`));
  };

  it("doesn't stop the tag rebuild", async () => {
    const before = seed();
    actor.admin = true;

    const result = await updateTagsFromContent();

    expect(result.data).toMatchObject({ processed: 2, updated: 2 });
    [early, good].forEach((file) => expect(metaOf(file).tags).toEqual(["fresh"]));
    expect(read(planPath)).toBe(before);
  });

  it("doesn't stop a username change", async () => {
    const before = seed();

    expect(await renameGrants("bob", "robert")).toMatchObject({ touched: 2, clean: false });
    [early, good].forEach((file) => expect(metaOf(file).sharedWith).toBe("robert:rw"));
    expect(read(planPath)).toBe(before);
  });

  it("doesn't stop the clean up after a deleted user", async () => {
    const before = seed();

    expect(await revokeGrants("bob")).toMatchObject({ touched: 2, clean: false });
    [early, good].forEach((file) => expect(String(metaOf(file).sharedWith)).not.toContain("bob"));
    expect(read(planPath)).toBe(before);
  });
});

describe("a header that loses its last field", () => {
  const alice = { username: "alice" } as SanitisedUser;

  it("doesn't let the text below take its place when the last tag goes", async () => {
    put(planPath, `---\ntags:\n  - old\n---\n${SECOND}\nhello\n`);

    const result = await spliceNote(alice, pathUuid(planPath), (body) => ({ body }), { untag: ["old"] });

    expect(result.success).toBe(true);
    expect(metaOf(planPath).uuid).toBeUndefined();
    expect(metaOf(planPath).sharedWith).toBeUndefined();
    expect(read(planPath)).toContain(SECOND);
  });

  it("doesn't let the text below take its place when a share follows its folder again", async () => {
    put(planPath, `---\nsharedWith: bob:rw\n---\n---\nfirst: 1\n---\n${SECOND}\nhello\n`);
    put(
      at(Modes.NOTES, "alice", "Home", CATEGORY_INFO_FILE),
      JSON.stringify({
        uuid: "home-uuid",
        sharing: { users: { bob: { canRead: true, canEdit: true, canDelete: false } }, inherit: true },
      }),
    );

    const result = await inheritItem(Modes.NOTES, pathUuid(planPath));

    expect(result.success).toBe(true);
    expect(metaOf(planPath).uuid).toBeUndefined();
    expect(metaOf(planPath).sharedWith).toBeUndefined();
    expect(read(planPath)).toContain(SECOND);
  });

  it("keeps a block at the top of the text, byte for byte, when a share follows its folder again", async () => {
    const body = `---\nfirst: 1\ntags:   [a]\n---\nhello`;
    put(planPath, plan("", body));
    put(
      at(Modes.NOTES, "alice", "Home", CATEGORY_INFO_FILE),
      JSON.stringify({
        uuid: "home-uuid",
        sharing: { users: { bob: { canRead: true, canEdit: true, canDelete: false } }, inherit: true },
      }),
    );

    const result = await inheritItem(Modes.NOTES, PLAN);

    expect(result.success).toBe(true);
    expect(metaOf(planPath).sharedWith).toBeUndefined();
    expect(extractYamlMetadata(read(planPath)).contentWithoutMetadata).toBe(body);
  });

  it("keeps a block at the top of the text, byte for byte, in a clone", async () => {
    const body = `---\nfirst: 1\ntags:   [a]\n---\nhello`;
    put(planPath, plan("", body));

    const result = await cloneNote(form({ uuid: PLAN, category: "Home" }));

    expect(result.error).toBeUndefined();
    const copy = everyFile().find((name) => !name.endsWith("plan.md"))!;
    const written = read(at(Modes.NOTES, copy));
    expect(extractYamlMetadata(written).contentWithoutMetadata).toBe(body);
    expect(metaOf(at(Modes.NOTES, copy)).first).toBeUndefined();
  });

  it("doesn't let a patched text become the header of a note that had none", async () => {
    put(planPath, "hello\n");
    const uuid = pathUuid(planPath);

    const result = await spliceNote(alice, uuid, (body) => ({ body: `${SECOND}\n${body}` }));

    expect(result.success).toBe(true);
    expect(metaOf(planPath).uuid).toBeUndefined();
    expect(metaOf(planPath).sharedWith).toBeUndefined();
    expect(read(planPath)).toContain(`${SECOND}\nhello\n`);
  });
});

describe("ordinary headers", () => {
  it("still saves a header with an anchor", async () => {
    put(planPath, plan("base: &b {x: 1}\ncopy: *b"));

    expect((await updateNote(edit("---\nmore: &m [1, 2]\nagain: *m\n---\nafter"))).error).toBeUndefined();
    expect(metaOf(planPath)).toMatchObject({
      uuid: PLAN,
      sharedWith: "bob:rw",
      base: { x: 1 },
      copy: { x: 1 },
      more: [1, 2],
      again: [1, 2],
    });
  });

  it("still ignores a stubborn value in a field Jotty fills in itself", async () => {
    put(planPath, plan());

    expect((await updateNote(edit("---\nowner: &x [*x]\n---\nafter"))).error).toBeUndefined();
    expect(metaOf(planPath)).toMatchObject({ uuid: PLAN, sharedWith: "bob:rw" });
    expect(metaOf(planPath).owner).toBeUndefined();
  });

  it("patches one word and leaves every other byte alone", async () => {
    const before = put(planPath, plan("weight:   42", "one two"));

    const response = await PATCH(
      request(`/api/notes/${PLAN}`, "PATCH", { find: "two", replace: "three" }),
      asked(),
    );

    expect(response.status).toBe(200);
    expect(read(planPath)).toBe(before.replace("two", "three"));
  });
});
