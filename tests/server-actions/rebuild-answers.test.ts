import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import path from "path";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "fs";

const { home, root, actor, shell, hold } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();
  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-rebuild-")));
  return {
    home: previous,
    root: process.cwd(),
    actor: { username: "alice" },
    shell: { searches: 0 },
    hold: { gate: null as Promise<void> | null },
  };
});

vi.unmock("fs/promises");
vi.unmock("unified");
vi.unmock("unist-util-visit");
vi.unmock("@/app/_utils/checklist-utils");

vi.mock("@/app/_utils/shell-utils", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_utils/shell-utils")>();
  return {
    ...real,
    boxedShell: (...args: Parameters<typeof real.boxedShell>) => {
      shell.searches += 1;
      return real.boxedShell(...args);
    },
  };
});
vi.mock("@/app/_server/actions/relations/attachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/relations/attachments")>()),
  syncAttachments: async () => {
    await hold.gate;
    return 0;
  },
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/log", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
  logContentEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/app/_server/actions/history/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/history/repo")>()),
  historyEnabled: async () => false,
  commitNote: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/app/_server/actions/users/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/queries")>()),
  getUsername: async () => actor.username,
  getCurrentUser: async () => (actor.username ? { username: actor.username } : null),
}));
vi.mock("@/app/_server/actions/users/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users/auth")>()),
  canAccessAllContent: async () => false,
}));

import { updateNote } from "@/app/_server/actions/note/crud";
import { loadPublicNote } from "@/app/_server/actions/note/public-view";
import { viewNote } from "@/app/_server/actions/note/viewer";
import { dropByPrefix } from "@/app/_server/actions/lib/metadata-cache";
import { indexItemFile } from "@/app/_server/actions/relations/indexer";
import { rebuildOwnerRelations, rebuildRelations, reconcileRelations } from "@/app/_server/actions/relations/night-shift";
import { closeRelationsDb, relationsDb, relationsStatus, setRelationsStatus, startRebuild } from "@/app/_server/actions/relations/store";
import { RelationsStatus } from "@/app/_consts/relations";
import { DATA_DIR, USERS_FILE } from "@/app/_consts/files";
import { Modes } from "@/app/_types/enums";
import { grepClaimants } from "@/app/_utils/grep-utils";

const NOTE = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const OLD = "2020-01-01T00:00:00.000Z";
const NEW = "2024-01-01T00:00:00.000Z";
const FILLERS = 60;
const QUESTIONS = 5;
const SHARED = "the shared words";
const PRIVATE = "nobody else's words";

const at = (...parts: string[]) => path.join(root, DATA_DIR, ...parts);
const noteAt = (folder: string, name: string) => at(Modes.NOTES, "alice", folder, `${name}.md`);
const DB = path.join(root, "relations.db");
const put = (filePath: string, content: string) => {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
};
const note = (uuid: string, created: string, share: string, body: string) =>
  `---\nuuid: ${uuid}\ntitle: ${body}\ncreatedAt: ${created}\n${share}---\n${body}\n`;
const filler = (index: number) => `b2b2b2b2-b2b2-4b2b-8b2b-${String(index).padStart(12, "0")}`;

const sharedText = (created: string) => note(NOTE, created, "sharedWith: bob:rw, public:r\n", SHARED);
const privateText = (created: string) => note(NOTE, created, "", PRIVATE);

const as = async <T>(username: string, run: () => Promise<T>): Promise<T> => {
  actor.username = username;
  return run();
};
const openAs = async (username: string) => (await as(username, () => viewNote(NOTE)))?.content?.trim();
const saveAs = (username: string, content: string) => {
  const formData = new FormData();
  Object.entries({ uuid: NOTE, title: SHARED, content }).forEach(([key, value]) => formData.append(key, value));
  return as(username, () => updateNote(formData));
};

const finishIndex = async () => {
  await reconcileRelations();
  expect(relationsStatus()).toBe(RelationsStatus.READY);
  dropByPrefix("");
};

const pressed: Array<{ finish: () => Promise<void> }> = [];

const pressRebuild = () => {
  let open = () => {};
  let fail = (_: Error) => {};
  hold.gate = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  hold.gate.catch(() => undefined);
  const rebuilt = rebuildRelations();
  expect(relationsStatus()).toBe(RelationsStatus.BUILDING);
  const rebuild = {
    finish: async () => {
      open();
      await rebuilt;
    },
    die: async () => {
      fail(new Error("the lights went out"));
      await rebuilt;
      hold.gate = null;
    },
  };
  pressed.push(rebuild);
  return rebuild;
};

const reopen = () => {
  closeRelationsDb();
  dropByPrefix("");
};

const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  dropByPrefix("");
  shell.searches = 0;
  const answer = await run();
  expect(shell.searches).toBe(0);
  return answer;
};

const everyDoor = async () => {
  expect(await quietly(() => openAs("bob"))).toBe(SHARED);
  expect((await quietly(() => as("", () => loadPublicNote(NOTE))))?.note.content?.trim()).toBe(SHARED);
  expect(await quietly(() => saveAs("alice", SHARED))).toMatchObject({ success: true });
};

beforeEach(() => {
  closeRelationsDb();
  hold.gate = null;
  rmSync(at(), { recursive: true, force: true });
  process.env.JOTTY_RELATIONS_DB = DB;
  ["", "-wal", "-shm"].forEach((suffix) => rmSync(`${DB}${suffix}`, { force: true }));
  put(path.join(root, USERS_FILE), JSON.stringify([{ username: "alice" }, { username: "bob" }]));
  put(noteAt("Home", "plan"), sharedText(OLD));
  Array.from({ length: FILLERS }, (_, index) =>
    put(noteAt("Home", `filler ${index}`), note(filler(index), OLD, "", `filler ${index}`)),
  );
  dropByPrefix("");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  await Promise.all(pressed.splice(0).map((rebuild) => rebuild.finish()));
  await reconcileRelations();
});

afterAll(() => {
  closeRelationsDb();
  delete process.env.JOTTY_RELATIONS_DB;
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

describe("rebuilding a finished index", () => {
  it("answers from the old one, without looking through the files", async () => {
    await finishIndex();
    const rebuild = pressRebuild();
    await everyDoor();
    await rebuild.finish();
    expect(relationsStatus()).toBe(RelationsStatus.READY);
    await everyDoor();
  });

  it("still does when the button is pressed twice", async () => {
    await finishIndex();
    const rebuild = pressRebuild();
    const again = rebuildRelations();
    await everyDoor();
    await rebuild.finish();
    await again;
  });

  it("still does when the rebuild dies halfway and Jotty restarts", async () => {
    await finishIndex();
    await pressRebuild().die();
    reopen();
    expect(relationsStatus()).toBe(RelationsStatus.BUILDING);
    await everyDoor();
    await finishIndex();
  });
});

describe("an index that never finished", () => {
  const halfBuilt = () => {
    const secret = noteAt("Zoo", "secret");
    put(secret, privateText(NEW));
    setRelationsStatus(RelationsStatus.BUILDING);
    indexItemFile(secret, readFileSync(secret, "utf-8"), statSync(secret).mtimeMs);
  };
  const bothFound = async () => {
    dropByPrefix("");
    shell.searches = 0;
    expect(await grepClaimants(at(Modes.NOTES), NOTE)).toHaveLength(2);
    expect(shell.searches).toBeGreaterThan(0);
    expect(await openAs("bob")).toBe(SHARED);
  };

  it("looks through the files on a first start", async () => {
    halfBuilt();
    await bothFound();
  });

  it("looks through them when Rebuild is pressed at that moment", async () => {
    halfBuilt();
    const rebuild = pressRebuild();
    indexItemFile(noteAt("Zoo", "secret"), readFileSync(noteAt("Zoo", "secret"), "utf-8"), 1);
    expect(await grepClaimants(at(Modes.NOTES), NOTE)).toHaveLength(2);
    await bothFound();
    await rebuild.finish();
  });

  it("looks through them after a finished index was deleted", async () => {
    await finishIndex();
    await pressRebuild().die();
    closeRelationsDb();
    ["", "-wal", "-shm"].forEach((suffix) => rmSync(`${DB}${suffix}`, { force: true }));
    halfBuilt();
    await bothFound();
  });
});

describe.each([
  ["older", OLD, NEW],
  ["younger", NEW, OLD],
])("two files with one ID, the shared one %s, all through a rebuild", (_, sharedAt, privateAt) => {
  const shared = noteAt("Home", "plan");
  const secret = noteAt("Zoo", "secret");
  const changes: Array<[string, () => void]> = [
    ["nothing else happens", () => undefined],
    ["another private copy is added", () => cpSync(secret, noteAt("Attic", "aaa"))],
    ["the shared one is moved", () => {
      mkdirSync(path.dirname(noteAt("Moved", "plan")), { recursive: true });
      renameSync(shared, noteAt("Moved", "plan"));
    }],
    ["the private one is moved", () => renameSync(secret, noteAt("Home", "aaa"))],
    ["the private one is deleted", () => rmSync(secret)],
  ];

  beforeEach(async () => {
    put(shared, sharedText(sharedAt));
    put(secret, privateText(privateAt));
    await finishIndex();
  });

  const moments = changes.flatMap(([name, change]) =>
    [0, 2].map((moment) => [name, moment, change] as const),
  );

  it.each(moments)("%s at question %i: the guest gets the shared one", async (_name, moment, change) => {
    const rebuild = pressRebuild();
    for (let asked = 0; asked < QUESTIONS; asked += 1) {
      if (asked === moment) change();
      dropByPrefix("");
      expect(await openAs("bob")).toBe(SHARED);
      expect((await as("", () => loadPublicNote(NOTE)))?.note.content?.trim()).toBe(SHARED);
    }
    expect(relationsStatus()).toBe(RelationsStatus.BUILDING);
    await rebuild.finish();
    dropByPrefix("");
    expect(await openAs("bob")).toBe(SHARED);
  });

  it.each([
    ["the whole index", RelationsStatus.BUILDING],
    ["one person's files", RelationsStatus.READY],
  ])("the shared one is moved and only the private one is read again so far, rebuilding %s", async (_name, status) => {
    mkdirSync(path.dirname(noteAt("Moved", "plan")), { recursive: true });
    renameSync(shared, noteAt("Moved", "plan"));
    if (status === RelationsStatus.BUILDING) startRebuild();
    expect(relationsStatus()).toBe(status);
    indexItemFile(secret, readFileSync(secret, "utf-8"), statSync(secret).mtimeMs);
    dropByPrefix("");
    expect(await openAs("bob")).toBe(SHARED);
    expect((await as("", () => loadPublicNote(NOTE)))?.note.content?.trim()).toBe(SHARED);

    if (status === RelationsStatus.READY) await rebuildOwnerRelations("alice");
    else await reconcileRelations();
    expect(relationsDb().prepare("SELECT path FROM clashes WHERE path = ?").all(shared)).toEqual([]);
    dropByPrefix("");
    expect(await openAs("bob")).toBe(SHARED);
  });

  it("a guest's save lands in the shared one", async () => {
    const before = readFileSync(secret, "utf-8");
    const rebuild = pressRebuild();
    expect(await saveAs("bob", "bob was here")).toMatchObject({ success: true });
    await rebuild.finish();
    expect(readFileSync(shared, "utf-8")).toContain("bob was here");
    expect(readFileSync(secret, "utf-8")).toBe(before);
  });

  it("nobody gets the private one when the shared one is deleted", async () => {
    const rebuild = pressRebuild();
    rmSync(shared);
    dropByPrefix("");
    expect(await openAs("bob")).toBeUndefined();
    expect(await as("", () => loadPublicNote(NOTE))).toBeNull();
    await rebuild.finish();
    expect(await openAs("bob")).toBeUndefined();
    expect(existsSync(secret)).toBe(true);
  });
});
