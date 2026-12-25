import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

vi.unmock("fs/promises");
vi.mock("@/app/_server/actions/log", () => ({ logAudit: vi.fn(), logContentEvent: vi.fn() }));

import { publicResolve } from "@/app/_server/actions/lib/legacy-lookup";
import { pathUuid } from "@/app/_server/actions/lib/read-only";
import { closeRelationsDb, setRelationsStatus } from "@/app/_server/actions/relations/store";
import { RelationsStatus } from "@/app/_consts/relations";
import { ItemTypes, Modes } from "@/app/_types/enums";

const SEALED = 0o555;
const OPEN = 0o755;
const IS_ROOT = process.getuid?.() === 0;

let root: string;
let folder: string;
let dbBefore: string | undefined;

const plant = (name: string, header: string) => {
  const file = path.join(folder, `${name}.md`);
  fs.writeFileSync(file, `---\n${header}\n---\nhi`);
  return file;
};

const visit = (name: string) => publicResolve(Modes.NOTES, "Docs", name, ItemTypes.NOTE);

describe("old public links in a read only folder", () => {
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "jotty-sealed-")));
    folder = path.join(root, "data/notes/alice/Docs");
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(path.join(root, "data/users"), { recursive: true });
    fs.writeFileSync(path.join(root, "data/users/users.json"), JSON.stringify([{ username: "alice" }]));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    dbBefore = process.env.JOTTY_RELATIONS_DB;
    process.env.JOTTY_RELATIONS_DB = path.join(root, "relations.db");
    closeRelationsDb();
    setRelationsStatus(RelationsStatus.READY);
  });

  afterEach(() => {
    fs.chmodSync(folder, OPEN);
    closeRelationsDb();
    process.env.JOTTY_RELATIONS_DB = dbBefore;
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.skipIf(IS_ROOT)("opens a public note that never got a uuid", async () => {
    const file = plant("plan", "title: Plan\nsharedWith: public:r");
    const bytes = fs.readFileSync(file, "utf-8");
    fs.chmodSync(folder, SEALED);

    expect(await visit("plan")).toBe(pathUuid(file));
    expect(fs.readFileSync(file, "utf-8")).toBe(bytes);
    expect(fs.readdirSync(folder)).toEqual(["plan.md"]);
  });

  it.skipIf(IS_ROOT)("gives nothing for a private one", async () => {
    plant("diary", "title: Diary");
    fs.chmodSync(folder, SEALED);

    expect(await visit("diary")).toBeNull();
  });

  it("waits for the owner when the folder is writable", async () => {
    const file = plant("plan", "title: Plan\nsharedWith: public:r");
    const bytes = fs.readFileSync(file, "utf-8");

    expect(await visit("plan")).toBeNull();
    expect(fs.readFileSync(file, "utf-8")).toBe(bytes);
  });
});
