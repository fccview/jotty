import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import path from "path";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "fs";

const { home, root, actor, git } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-same-id-")));

  return {
    home: previous,
    root: process.cwd(),
    actor: { username: "bob" as string | null, admin: false },
    git: { asked: [] as string[], files: {} as Record<string, string> },
  };
});

vi.unmock("fs/promises");
vi.unmock("unified");
vi.unmock("unist-util-visit");
vi.unmock("@/app/_utils/checklist-utils");

vi.mock("simple-git", () => ({
  simpleGit: () => ({
    raw: async (args: string[]) => {
      if (args[0] === "ls-tree") return Object.keys(git.files).join("\0");
      git.asked.push(args[args.length - 1]);
      return "";
    },
    show: async ([spec]: string[]) => git.files[spec.slice(spec.indexOf(":") + 1)],
    log: async () => ({ latest: { date: "2024-01-01T00:00:00Z" } }),
  }),
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/log", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
  logContentEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/app/_server/actions/history/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/history/repo")>()),
  historyEnabled: async () => true,
  ensureRepo: async () => undefined,
  commitNote: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/app/_server/actions/users/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/queries")>()),
  getUsername: async () => actor.username || "",
  getCurrentUser: async () => (actor.username ? { username: actor.username } : null),
}));
vi.mock("@/app/_server/actions/users/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/auth")>()),
  canAccessAllContent: async () => actor.admin,
}));

vi.mock("@/app/_server/actions/api/authenticate", () => ({
  authenticateApiKey: async (key: string) => (key ? { username: actor.username, isAdmin: false } : null),
}));

import { NextRequest } from "next/server";
import { GET as notesGet } from "@/app/api/notes/route";
import { DELETE as noteDelete, GET as noteGet, PATCH as notePatch, PUT as notePut } from "@/app/api/notes/[noteId]/route";
import { GET as listsGet } from "@/app/api/checklists/route";
import { DELETE as listDelete, GET as listGet, PUT as listPut } from "@/app/api/checklists/[listId]/route";
import { cloneNote, deleteNote, updateNote } from "@/app/_server/actions/note/crud";
import { getNoteById, getUserNotes } from "@/app/_server/actions/note/queries";
import { readNoteBodies, viewNote } from "@/app/_server/actions/note/viewer";
import { loadPublicNote } from "@/app/_server/actions/note/public-view";
import { cloneChecklist, deleteList, updateList } from "@/app/_server/actions/checklist/crud";
import { getListById, getUserChecklists } from "@/app/_server/actions/checklist/queries";
import { clearAllChecklistItems } from "@/app/_server/actions/checklist/converters";
import { viewList } from "@/app/_server/actions/checklist/viewer";
import { loadPublicChecklist } from "@/app/_server/actions/checklist/public-view";
import { updateItem } from "@/app/_server/actions/checklist-item/crud";
import { dropItem } from "@/app/_server/actions/checklist-item/drop";
import { getMedatadaTitle } from "@/app/_server/actions/config/helpers";
import { getHistory, getVersion } from "@/app/_server/actions/history";
import { moveNode } from "@/app/_server/actions/category/move";
import { rollRecurring } from "@/app/_server/actions/checklist/recurring";
import { getTempoData } from "@/app/_server/actions/kanban/tempo";
import { dropByPrefix } from "@/app/_server/actions/lib/metadata-cache";
import { indexItemFile } from "@/app/_server/actions/relations/indexer";
import { closeRelationsDb, setRelationsStatus } from "@/app/_server/actions/relations/store";
import { RelationsStatus } from "@/app/_consts/relations";
import { ARCHIVED_DIR_NAME, DATA_DIR, USERS_FILE } from "@/app/_consts/files";
import { locateItem, mayDo, mayView } from "@/app/_server/actions/attachments/access";
import { attachTo, listAttachments } from "@/app/_server/actions/attachments";
import { adoptUrls } from "@/app/_server/actions/attachments/adopt";
import { attachmentFolders, folderFiles, searchAttachments } from "@/app/_server/actions/attachments/browse";
import { deleteAs } from "@/app/_server/actions/attachments/write";
import { folderOf } from "@/app/_server/actions/attachments/store";
import { GET as fileGet } from "@/app/api/attachment/[itemUuid]/[name]/route";
import { syncAttachments } from "@/app/_server/actions/relations/attachments";
import { publicLinksFor } from "@/app/_server/actions/relations/public";
import { neighbourhoodFor, relatedFor } from "@/app/_server/actions/relations/explore";
import { getItemRelations } from "@/app/_server/actions/relations";
import { toggleArchive } from "@/app/_server/actions/dashboard";
import { itemShares, usersWithAccess } from "@/app/_server/actions/share/lookups";
import { leaveItem, shareItem, unshareItem } from "@/app/_server/actions/share/operations";
import { assignItem } from "@/app/_server/actions/kanban/tweaker";
import { addComment, getComments } from "@/app/_server/actions/comments";
import { renameGrants, revokeGrants } from "@/app/_server/actions/share/rename";
import { scanReminders } from "@/app/_server/actions/reminders/scanner";
import { attachmentUrl } from "@/app/_consts/attachments";
import type { Note, SanitisedUser } from "@/app/_types";
import { Modes, PermissionTypes } from "@/app/_types/enums";

const NOTE = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const LIST = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const OLD = "2020-01-01T00:00:00.000Z";
const NEW = "2024-01-01T00:00:00.000Z";
const HASH = "abcdef1234567";
const DAILY = `{"rrule":"FREQ=DAILY;INTERVAL=1","dtstart":"2024-01-01T00:00:00Z","nextDue":"2024-01-02T00:00:00Z"}`;
const SPENT = `[{"id":"t1","startTime":"2024-01-02T10:00:00.000Z","duration":5}]`;

const at = (...parts: string[]) => path.join(root, DATA_DIR, ...parts);
const inRepo = (filePath: string) => path.relative(at(Modes.NOTES, "alice"), filePath);
const read = (filePath: string) => readFileSync(filePath, "utf-8");
const put = (filePath: string, content: string) => {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
};

const placed = (shared: string, own: string) => ({
  sharedNote: at(Modes.NOTES, "alice", shared, "plan.md"),
  ownNote: at(Modes.NOTES, "alice", own, "diary.md"),
  sharedList: at(Modes.CHECKLISTS, "alice", shared, "Shop.md"),
  ownList: at(Modes.CHECKLISTS, "alice", own, "Gifts.md"),
});
let paths = placed(ARCHIVED_DIR_NAME, "Home");

const note = (title: string, created: string, shared: string, body: string) =>
  `---\nuuid: ${NOTE}\ntitle: ${title}\ncreatedAt: ${created}\n${shared}---\n${body}\n`;
const list = (title: string, created: string, shared: string, text: string) =>
  `---\nuuid: ${LIST}\ntitle: ${title}\nchecklistType: task\ncreatedAt: ${created}\n${shared}---\n- [ ] ${text} | id:i1 | status:todo | time:${SPENT}\n`;

const form = (fields: Record<string, string>) => {
  const formData = new FormData();
  Object.entries(fields).forEach(([key, value]) => formData.append(key, value));
  return formData;
};

const ask = (route: string, method = "GET", body?: object) =>
  new NextRequest(`http://localhost/api/${route}`, {
    method,
    headers: { "x-api-key": "key", "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
  });
const noteAt = { params: Promise.resolve({ noteId: NOTE }) };
const listAt = { params: Promise.resolve({ listId: LIST }) };

const ages = [
  { name: "shared one older, lists in memory", sharedOlder: true, warm: true, indexed: false },
  { name: "shared one older, nothing in memory", sharedOlder: true, warm: false, indexed: false },
  { name: "shared one younger, lists in memory", sharedOlder: false, warm: true, indexed: false },
  { name: "shared one younger, nothing in memory", sharedOlder: false, warm: false, indexed: false },
  { name: "shared one older, indexed and in memory", sharedOlder: true, warm: true, indexed: true },
  { name: "shared one younger, indexed and in memory", sharedOlder: false, warm: true, indexed: true },
];

const states = [
  ...ages.map((state) => ({ ...state, folders: "shared one put away", swapped: false })),
  ...ages.map((state) => ({ ...state, folders: "other one put away", swapped: true })),
];

const setUp = async (state: (typeof states)[number], shared = "sharedWith: bob:rwd, public:r\n") => {
  paths = state.swapped ? placed("Home", ARCHIVED_DIR_NAME) : placed(ARCHIVED_DIR_NAME, "Home");
  const [sharedAt, ownAt] = state.sharedOlder ? [OLD, NEW] : [NEW, OLD];
  put(paths.sharedNote, note("Plan", sharedAt, shared, "shared text"));
  put(paths.ownNote, note("Diary", ownAt, "", "other text"));
  put(paths.sharedList, list("Shop", sharedAt, shared, "shared milk"));
  put(paths.ownList, list("Gifts", ownAt, "", "other ring"));

  dropByPrefix("");
  if (state.indexed) {
    setRelationsStatus(RelationsStatus.READY);
    Object.values(paths).forEach((filePath) => indexItemFile(filePath, read(filePath), Date.now()));
  }
  if (state.warm) {
    await getUserNotes({ username: "alice" });
    await getUserNotes({ username: "alice", summarize: true });
    await getUserChecklists({ username: "alice" });
    await getUserChecklists({ username: "alice", summarize: true });
  }
};

const everythingOf = (dir: string): string =>
  existsSync(dir)
    ? (readdirSync(dir, { recursive: true, withFileTypes: true }) as import("fs").Dirent[])
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .map((entry) => read(path.join(entry.parentPath, entry.name)))
        .join("\n")
    : "";

beforeEach(() => {
  closeRelationsDb();
  rmSync(at(), { recursive: true, force: true });
  process.env.JOTTY_RELATIONS_DB = path.join(root, "relations.db");
  rmSync(process.env.JOTTY_RELATIONS_DB, { force: true });
  setRelationsStatus(RelationsStatus.BUILDING);
  put(
    path.join(root, USERS_FILE),
    JSON.stringify([{ username: "alice" }, { username: "bob" }, { username: "carol" }]),
  );
  actor.username = "bob";
  actor.admin = false;
  git.asked = [];
  git.files = {};
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterAll(() => {
  closeRelationsDb();
  delete process.env.JOTTY_RELATIONS_DB;
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

describe.each(states)("twins, $name, $folders", (state) => {
  let ownNote: string;
  let ownList: string;

  beforeEach(async () => {
    await setUp(state);
    ownNote = read(paths.ownNote);
    ownList = read(paths.ownList);
  });

  const untouched = () => {
    expect(existsSync(paths.ownNote) && read(paths.ownNote)).toBe(ownNote);
    expect(existsSync(paths.ownList) && read(paths.ownList)).toBe(ownList);
  };

  it("opens a note", async () => {
    expect((await viewNote(NOTE))?.title).toBe("Plan");
    expect(JSON.stringify(await readNoteBodies([NOTE]))).not.toMatch(/other (text|ring)/);
    expect((await getMedatadaTitle(Modes.NOTES, NOTE)).title).toContain("Plan");
  });

  it("opens a list", async () => {
    expect((await viewList(LIST))?.title).toBe("Shop");
    expect((await getMedatadaTitle(Modes.CHECKLISTS, LIST)).title).toContain("Shop");
    const spent = await getTempoData(form({ uuid: LIST, startDate: "2024-01-01", endDate: "2024-02-01" }));
    expect(JSON.stringify(spent)).toContain("shared milk");
    expect(JSON.stringify(spent)).not.toMatch(/other (text|ring)/);
  });

  it("lists", async () => {
    const seen = await Promise.all([
      getUserNotes({ username: "bob" }),
      getUserNotes({ username: "bob", summarize: true, allowArchived: true }),
      getUserChecklists({ username: "bob" }),
      getUserChecklists({ username: "bob", summarize: true, allowArchived: true }),
    ]);

    expect(seen.every((result) => result.success)).toBe(true);
    expect(JSON.stringify(seen)).not.toMatch(/other (text|ring)|Diary|Gifts/);
  });

  it("repeats", async () => {
    const due = (title: string, created: string, shared: string, text: string) =>
      list(title, created, shared, text)
        .replace("- [ ]", "- [x]")
        .replace(" | time:", ` | recurrence:${DAILY} | time:`);
    const [sharedAt, ownAt] = state.sharedOlder ? [OLD, NEW] : [NEW, OLD];
    put(paths.sharedList, due("Shop", sharedAt, "sharedWith: bob:rwd\n", "shared milk"));
    put(paths.ownList, due("Gifts", ownAt, "", "other ring"));
    ownList = read(paths.ownList);
    dropByPrefix("");

    const open = (await getListById(LIST, "bob"))!;
    expect(open.title).toBe("Shop");
    expect(JSON.stringify(await rollRecurring(open, "bob"))).not.toMatch(/other ring|Gifts/);
    untouched();
    expect(read(paths.sharedList)).toContain("shared milk");
    expect(read(paths.sharedList)).not.toContain("- [x]");
  });

  it("moves", async () => {
    await moveNode(
      form({ mode: Modes.NOTES, activeType: "item", activeUuid: NOTE, overType: "category", targetCategoryPath: "Work" }),
    );

    untouched();
  });

  it("copies", async () => {
    await cloneNote(form({ uuid: NOTE, category: "Home" }));
    await cloneChecklist(form({ uuid: LIST, category: "Home" }));

    const copies = everythingOf(at(Modes.NOTES, "bob")) + everythingOf(at(Modes.CHECKLISTS, "bob"));
    expect(copies).toContain("shared text");
    expect(copies).toContain("shared milk");
    expect(copies).not.toMatch(/other (text|ring)/);
  });

  it("looks back", async () => {
    git.files = { [inRepo(paths.ownNote)]: ownNote, [inRepo(paths.sharedNote)]: read(paths.sharedNote) };

    await getHistory(NOTE, "alice");
    expect(git.asked.filter((file) => file.endsWith(".md"))).toEqual([inRepo(paths.sharedNote)]);
    const version = await getVersion(NOTE, "alice", HASH);
    expect(version.data?.title).toBe("Plan");
  });

  it("looks back further", async () => {
    git.files = { [inRepo(paths.ownNote)]: ownNote };

    expect(JSON.stringify(await getVersion(NOTE, "alice", HASH))).not.toMatch(/other (text|ring)/);
  });

  it("edits", async () => {
    expect((await updateNote(form({ uuid: NOTE, title: "Plan", content: "from bob" }))).error).toBeUndefined();
    expect((await updateList(form({ uuid: LIST, title: "Shop" }))).error).toBeUndefined();
    const open = (await getListById(LIST, "bob"))!;
    const itemId = open.items[0].id;
    expect((await updateItem(open, form({ uuid: LIST, itemId, text: "shared milk and eggs" }), "bob", true)).success).toBe(true);
    const moved = await dropItem(form({ uuid: LIST, itemId, targetStatus: "in_progress", targetIndex: "0" }));
    expect(moved.success).toBe(true);

    untouched();
    expect(read(paths.sharedNote)).toContain("from bob");
    expect(read(paths.sharedList)).toContain("shared milk and eggs");
    expect(read(paths.sharedList)).toContain("status:in_progress");
  });

  it("clears", async () => {
    expect((await clearAllChecklistItems(form({ uuid: LIST, type: "completed" }))).success).toBe(true);
    expect(read(paths.sharedList)).toContain("shared milk");
    expect(read(paths.sharedList)).not.toMatch(/other (text|ring)/);

    expect((await clearAllChecklistItems(form({ uuid: LIST, type: "incomplete" }))).success).toBe(true);

    untouched();
    expect(read(paths.sharedList)).not.toContain("shared milk");
  });

  it("deletes", async () => {
    await deleteNote(form({ uuid: NOTE }));
    await deleteList(form({ uuid: LIST }));

    untouched();
    expect(existsSync(paths.sharedNote)).toBe(false);
    expect(existsSync(paths.sharedList)).toBe(false);
  });

  it("answers the api", async () => {
    const seen = await Promise.all([
      notesGet(ask("notes"), noteAt),
      listsGet(ask("checklists"), listAt),
      noteGet(ask("notes/x"), noteAt),
      listGet(ask("checklists/x"), listAt),
    ]);
    const texts = await Promise.all(seen.map((response) => response.text()));

    expect(seen.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(texts.join()).not.toMatch(/other (text|ring)|Diary|Gifts/);
    expect(texts[2]).toContain("shared text");
    expect(texts[3]).toContain("shared milk");
  });

  it("writes through the api", async () => {
    expect((await notePut(ask("notes/x", "PUT", { content: "put by bob" }), noteAt)).status).toBe(200);
    expect(read(paths.sharedNote)).toContain("put by bob");
    expect((await notePatch(ask("notes/x", "PATCH", { find: "put", replace: "patched" }), noteAt)).status).toBe(200);
    expect(read(paths.sharedNote)).toContain("patched by bob");
    expect((await listPut(ask("checklists/x", "PUT", { title: "Shop" }), listAt)).status).toBe(200);
    untouched();

    expect((await noteDelete(ask("notes/x", "DELETE"), noteAt)).status).toBe(200);
    expect((await listDelete(ask("checklists/x", "DELETE"), listAt)).status).toBe(200);
    untouched();
    expect(existsSync(paths.sharedNote)).toBe(false);
    expect(existsSync(paths.sharedList)).toBe(false);
  });

  it("keeps the pictures where they were", async () => {
    const item = (await locateItem(NOTE))!;

    expect(await mayView(item, "alice")).toBe(true);
    expect(await mayView(item, "carol")).toBe(true);
    expect(await mayView(item, "bob")).toBe(true);
    expect(await mayDo(item, "bob", PermissionTypes.EDIT)).toBe(state.sharedOlder);
  });

  const files = { shared: "beach.png", own: "x ray.png", loose: "loose.png" };
  const hang = async () => {
    const link = (name: string) => `![](${attachmentUrl(NOTE, name)})`;
    writeFileSync(paths.sharedNote, `${read(paths.sharedNote)}\n${link(files.shared)}\n`);
    writeFileSync(paths.ownNote, `${read(paths.ownNote)}\n${link(files.own)}\n`);
    Object.values(files).forEach((name) => put(path.join(folderOf(NOTE)!, name), name));
    dropByPrefix("");
    if (state.indexed) await syncAttachments(true);
  };
  const fetched = async (name: string) =>
    (await fileGet(ask("attachment/x"), { params: Promise.resolve({ itemUuid: NOTE, name: encodeURIComponent(name) }) })).status;

  it.each(["bob", "carol", null])("hands %s what the page shows", async (viewer) => {
    await hang();
    actor.username = viewer;

    expect(await fetched(files.shared)).toBe(200);
    expect(await fetched(files.own)).not.toBe(200);
    expect(await fetched(files.loose)).not.toBe(200);
  });

  it("lists what the page shows", async () => {
    await hang();

    const names = (await folderFiles(NOTE, 0)).data?.entries.map((file) => file.fileName);
    expect(names).toEqual([files.shared]);
    expect((await listAttachments(NOTE)).data?.map((file) => file.fileName)).toEqual([files.shared]);

    if (!state.indexed) return;
    const found = (await searchAttachments("png", 0)).data!.entries.map((file) => file.fileName);
    const counts = (await attachmentFolders(0)).data!.entries.map(({ count }) => count);
    expect(found).toEqual(state.swapped ? [files.shared] : []);
    expect(counts).toEqual(state.swapped ? [1] : []);
  });

  it("takes along what the page shows", async () => {
    await hang();
    const mine = "b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0";
    put(at(Modes.NOTES, "bob", "Home", "mine.md"), `---\nuuid: ${mine}\ntitle: Mine\n---\nmine\n`);
    dropByPrefix("");

    const wanted = Object.values(files).map((name) => attachmentUrl(NOTE, name));
    expect(Object.keys(await adoptUrls(mine, "bob", wanted))).toEqual([attachmentUrl(NOTE, files.shared)]);
    expect((await attachTo(mine, NOTE, files.own)).success).toBe(false);
    expect((await attachTo(mine, NOTE, files.shared)).success).toBe(true);

    const before = readdirSync(path.dirname(folderOf(NOTE)!));
    await cloneNote(form({ uuid: NOTE, category: "Home" }));
    const fresh = readdirSync(path.dirname(folderOf(NOTE)!)).filter((name) => !before.includes(name));
    expect(fresh).toHaveLength(1);
    expect(readdirSync(path.dirname(folderOf(NOTE)!) + `/${fresh[0]}`)).toEqual([files.shared]);
  });

  it("leaves throwing away to the owner", async () => {
    await hang();
    for (const name of Object.values(files)) {
      expect((await deleteAs("bob", NOTE, name)).success).toBe(false);
      expect(existsSync(path.join(folderOf(NOTE)!, name))).toBe(true);
    }

    actor.username = "alice";
    expect(await Promise.all(Object.values(files).map(fetched))).toEqual([200, 200, 200]);
    expect((await listAttachments(NOTE)).data).toHaveLength(3);
    expect((await deleteAs("alice", NOTE, files.loose)).success).toBe(true);
  });

  it("puts away", async () => {
    await setUp(state, "sharedWith: bob:rwd\n");
    ownNote = read(paths.ownNote);
    const listed = (await getUserNotes({ username: "bob", summarize: true, allowArchived: true })).data as Note[];
    const { content: _content, ...item } = listed.find((entry) => entry.uuid === NOTE) ?? { ...(await getNoteById(NOTE, "bob"))! };

    const result = await toggleArchive(item as Note, Modes.NOTES);

    expect(JSON.stringify(result)).not.toContain("other text");
    untouched();
    expect(everythingOf(at(Modes.NOTES)).match(/shared text/g)).toHaveLength(1);
    expect(everythingOf(at(Modes.NOTES)).match(/other text/g)).toHaveLength(1);
  });

  it("does not empty what it cannot load", async () => {
    actor.username = "carol";
    await setUp(state, "sharedWith: bob:rwd\n");

    const result = await toggleArchive({ uuid: NOTE, title: "Plan", owner: "alice" } as Note, Modes.NOTES);

    expect(result.success).toBe(false);
    untouched();
    expect(read(paths.sharedNote)).toContain("shared text");
  });

  it("saves what an admin has open", async () => {
    actor.username = "carol";
    actor.admin = true;
    const open = (await getNoteById(NOTE, "carol")) ?? (await getNoteById(NOTE))!;
    const before = { Plan: read(paths.sharedNote), Diary: read(paths.ownNote) };

    expect((await updateNote(form({ uuid: NOTE, title: open.title, content: "from carol" }))).error).toBeUndefined();

    expect(read(open.title === "Plan" ? paths.sharedNote : paths.ownNote)).toContain("from carol");
    const other = open.title === "Plan" ? "Diary" : "Plan";
    expect(read(other === "Plan" ? paths.sharedNote : paths.ownNote)).toBe(before[other]);
  });

  it("tells who is in", async () => {
    actor.username = "alice";
    for (const [mode, uuid, own] of [
      [Modes.NOTES, NOTE, "Diary"],
      [Modes.CHECKLISTS, LIST, "Gifts"],
    ] as const) {
      const type = mode === Modes.NOTES ? "note" : "checklist";
      const load = mode === Modes.NOTES ? getNoteById : getListById;
      const isOwn = (await load(uuid, "alice"))!.title === own;
      const ownFile = mode === Modes.NOTES ? paths.ownNote : paths.ownList;
      const sharedFile = mode === Modes.NOTES ? paths.sharedNote : paths.sharedList;

      const shares = await itemShares(uuid, type);
      expect(Object.keys(shares.users)).toEqual(isOwn ? [] : ["bob"]);
      expect(shares.isPublic).toBe(!isOwn);
      expect(await usersWithAccess(uuid, type)).toEqual(isOwn ? [] : ["bob"]);

      const before = [read(ownFile), read(sharedFile)];
      expect((await shareItem(mode, uuid, "carol")).success).toBe(true);
      expect(read(isOwn ? ownFile : sharedFile)).toContain("carol");
      expect(read(isOwn ? sharedFile : ownFile)).toBe(before[isOwn ? 1 : 0]);
      expect((await unshareItem(mode, uuid, "carol")).success).toBe(true);
      expect(read(isOwn ? ownFile : sharedFile)).not.toContain("carol");
    }
  });

  it("tells a guest who is in", async () => {
    expect(Object.keys((await itemShares(NOTE, "note")).users)).toEqual(["bob"]);
    expect((await leaveItem(Modes.NOTES, NOTE)).success).toBe(true);
    untouched();
    expect(read(paths.sharedNote)).not.toContain("bob");
  });

  it("follows a guest to a new name", async () => {
    expect((await renameGrants("bob", "robert")).clean).toBe(true);
    dropByPrefix("");
    expect((await getNoteById(NOTE, "robert"))?.content).toContain("shared text");
    expect((await getListById(LIST, "robert"))?.title).toBe("Shop");
    expect(await getNoteById(NOTE, "bob")).toBeUndefined();
    untouched();
  });

  it("lets a guest go for good", async () => {
    expect((await revokeGrants("bob")).clean).toBe(true);
    dropByPrefix("");
    expect(await getNoteById(NOTE, "bob")).toBeUndefined();
    expect(await getListById(LIST, "bob")).toBeUndefined();
    expect(read(paths.sharedNote)).toContain("public:r");
    untouched();
  });

  it("rings in the right house", async () => {
    const past = '{"datetime":"2024-01-01T00:00:00.000Z"}';
    [paths.sharedList, paths.ownList].forEach((filePath) =>
      writeFileSync(filePath, read(filePath).replace(" | time:", ` | reminder:${past} | time:`)),
    );
    dropByPrefix("");

    await scanReminders();

    const inbox = read(path.join(root, DATA_DIR, "notifications", "bob.json"));
    expect(inbox).toContain("shared milk");
    expect(inbox).not.toContain("other ring");
  });

  it("hands out work in the right house", async () => {
    actor.username = "alice";
    const isOwn = (await getListById(LIST, "alice"))!.title === "Gifts";
    const itemId = (await getListById(LIST, "alice"))!.items[0].id;

    expect((await assignItem({ username: "alice" } as SanitisedUser, LIST, itemId, "bob")).success).toBe(!isOwn);
    await addComment(form({ uuid: LIST, itemId, text: "hello @bob" }));

    const inbox = path.join(root, DATA_DIR, "notifications", "bob.json");
    expect(existsSync(inbox) ? read(inbox) : "").not.toMatch(/other ring|Gifts/);
    expect(existsSync(inbox)).toBe(!isOwn);
  });

  it("keeps talk about cards nobody sees", async () => {
    put(
      at(Modes.CHECKLISTS, "alice", ".comments", `${LIST}.json`),
      JSON.stringify({ boardUuid: LIST, items: { "own-card": [{ id: "c1", author: "alice", text: "psst", createdAt: NEW, parentId: null }] } }),
    );

    expect(JSON.stringify(await getComments(LIST, "own-card"))).not.toContain("psst");
  });

  it("knows the neighbours", async () => {
    if (!state.indexed) return;
    const friend = "b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0";
    const open = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
    const [sharedAt, ownAt] = state.sharedOlder ? [OLD, NEW] : [NEW, OLD];
    const link = `[x](/note/${open})`;
    put(paths.sharedNote, note("Plan", sharedAt, "sharedWith: bob:rwd, public:r\n", "shared words"));
    put(paths.ownNote, note("Diary", ownAt, "", `private Hospital visit [[Secret Place]] ${link}`));
    const mine = at(Modes.NOTES, "bob", "Home", "Hospital.md");
    const page = at(Modes.NOTES, "alice", "Home", "Page.md");
    put(mine, `---\nuuid: ${friend}\ntitle: Hospital\n---\nmine\n`);
    put(page, `---\nuuid: ${open}\ntitle: Page\nsharedWith: bob:r, public:r\n---\nsee [y](/note/${NOTE})\n`);
    [paths.sharedNote, paths.ownNote, mine, page].forEach((filePath) =>
      indexItemFile(filePath, read(filePath), Math.floor(statSync(filePath).mtimeMs)),
    );
    dropByPrefix("");

    const bob = { username: "bob" } as SanitisedUser;
    const seen = JSON.stringify(
      await Promise.all([
        relatedFor(bob, friend),
        relatedFor(bob, NOTE),
        relatedFor(bob, open),
        getItemRelations(NOTE),
        getItemRelations(friend),
        neighbourhoodFor(bob, { depth: 2, limit: 50, suggestions: true }),
        publicLinksFor(open),
        publicLinksFor(NOTE),
      ]),
    );

    expect(seen).toContain("Page");
    expect(seen).not.toMatch(/Diary|private|Secret Place|secret place/);
  });

  it("changes no file by looking", async () => {
    const before = Object.values(paths).map(read);
    await Promise.all([viewNote(NOTE), viewList(LIST), loadPublicNote(NOTE), getUserNotes({ username: "bob" })]);
    actor.username = "alice";
    await Promise.all([viewNote(NOTE), viewList(LIST), getUserNotes({ username: "alice", allowArchived: true })]);

    expect(Object.values(paths).map(read)).toEqual(before);
  });

  it("greets a visitor", async () => {
    actor.username = null;

    expect((await loadPublicNote(NOTE))?.note.title).toBe("Plan");
    expect((await loadPublicChecklist(LIST))?.checklist.title).toBe("Shop");
    expect((await getMedatadaTitle(Modes.NOTES, NOTE)).title).toContain("Plan");
  });

  it.each(["completed", "incomplete"])("clears the %s of one's own list, not of the neighbour's", async (type) => {
    const mine = at(Modes.CHECKLISTS, "bob", "Home", "Mine.md");
    put(mine, list("Mine", "2025-01-01T00:00:00.000Z", "", "my bread") + "- [x] my butter | id:i2 | status:completed\n");
    if (state.indexed) indexItemFile(mine, read(mine), Date.now());
    dropByPrefix("");
    const shared = read(paths.sharedList);

    expect((await getListById(LIST, "bob"))?.title).toBe("Mine");
    expect((await clearAllChecklistItems(form({ uuid: LIST, type }))).success).toBe(true);
    expect(read(paths.sharedList)).toBe(shared);
    untouched();
    expect(read(mine).includes("my butter")).toBe(type === "incomplete");
    expect(read(mine).includes("my bread")).toBe(type === "completed");
  });

  it("stays quiet for a stranger", async () => {
    await setUp(state, "sharedWith: bob:rwd\n");
    actor.username = "carol";

    expect(await viewNote(NOTE)).toBeUndefined();
    expect(await viewList(LIST)).toBeUndefined();
    expect(await loadPublicNote(NOTE)).toBeNull();
    expect((await updateNote(form({ uuid: NOTE, title: "Diary", content: "carol" }))).error).toBeTruthy();
    expect((await deleteNote(form({ uuid: NOTE }))).error).toBeTruthy();
    expect((await deleteList(form({ uuid: LIST }))).error).toBeTruthy();
    untouched();
    expect(read(paths.sharedNote)).toContain("shared text");
  });

  it("keeps read and write apart", async () => {
    await setUp(state, "sharedWith: bob:r\n");

    expect((await viewNote(NOTE))?.title).toBe("Plan");
    expect((await updateNote(form({ uuid: NOTE, title: "Plan", content: "from bob" }))).error).toBeTruthy();
    expect((await deleteNote(form({ uuid: NOTE }))).error).toBeTruthy();
    expect((await deleteList(form({ uuid: LIST }))).error).toBeTruthy();
    untouched();
    expect(read(paths.sharedNote)).toContain("shared text");
    expect(existsSync(paths.sharedList)).toBe(true);
  });

  it("stays the same for the owner", async () => {
    actor.username = "alice";
    const seenNote = (await getNoteById(NOTE, "alice"))!.title;
    const seenList = (await getListById(LIST, "alice"))!.title;
    const shared = [read(paths.sharedNote), read(paths.sharedList)];

    expect((await viewNote(NOTE))?.title).toBe(seenNote);
    expect((await updateNote(form({ uuid: NOTE, title: seenNote, content: "from alice" }))).error).toBeUndefined();
    await clearAllChecklistItems(form({ uuid: LIST, type: "incomplete" }));

    const writtenNote = seenNote === "Diary" ? paths.ownNote : paths.sharedNote;
    const writtenList = seenList === "Gifts" ? paths.ownList : paths.sharedList;
    expect(read(writtenNote)).toContain("from alice");
    expect(read(writtenList)).not.toContain("- [ ]");
    if (seenNote === "Diary") expect(read(paths.sharedNote)).toBe(shared[0]);
    if (seenList === "Gifts") expect(read(paths.sharedList)).toBe(shared[1]);
  });
});
