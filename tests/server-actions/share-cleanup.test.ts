import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

vi.unmock("fs/promises");
vi.unmock("proper-lockfile");

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));

import { revokeGrants } from "@/app/_server/actions/share/rename";
import { grepFilesByText, grepItemUuids } from "@/app/_utils/grep-utils";

const IS_ROOT = process.getuid?.() === 0;
const SEALED = 0o000;
const OPEN = 0o755;
const UUID = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const SHARED = `---\nuuid: ${UUID}\nsharedWith: carol:r\n---\nhello\n`;

let home: string;
let root: string;
let notes: string;
let sealed: string;
const searchPath = process.env.PATH;

const plant = (name: string, content = SHARED): string => {
  const file = path.join(notes, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

const grepThatStumbles = (found: string) => {
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "grep"), `#!/bin/sh\nprintf '%s\\n' '${found}'\nexit 2\n`, { mode: OPEN });
  process.env.PATH = `${bin}${path.delimiter}${searchPath}`;
};

beforeEach(() => {
  home = process.cwd();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "jotty-share-cleanup-")));
  process.chdir(root);
  notes = path.join(root, "data", "notes", "alice");
  sealed = path.join(notes, "Sealed");
});

afterEach(() => {
  process.env.PATH = searchPath;
  if (fs.existsSync(sealed)) fs.chmodSync(sealed, OPEN);
  process.chdir(home);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("cleaning up after a user, when grep can't read everything", () => {
  it("keeps the files grep did find", async () => {
    const file = plant("Home/plan.md");
    grepThatStumbles(file);

    expect(await grepFilesByText(notes, "carol", "*.md")).toEqual([file]);
  });

  it("keeps the uuids grep did find", async () => {
    plant("Home/plan.md");
    grepThatStumbles(`uuid: ${UUID}`);

    expect(await grepItemUuids(notes)).toEqual([UUID]);
  });

  it.skipIf(IS_ROOT)("still takes the name off what it can read", async () => {
    const file = plant("Home/plan.md");
    plant("Sealed/other.md");
    fs.chmodSync(sealed, SEALED);

    await revokeGrants("carol");

    expect(fs.readFileSync(file, "utf-8")).not.toContain("carol");
  });

  it("handles more matches than a megabyte of paths", async () => {
    const folder = path.join("Home", "n".repeat(200), "m".repeat(200));
    const count = 2500;
    for (let at = 0; at < count; at += 1) plant(path.join(folder, `${at}.md`), "carol");

    expect(await grepFilesByText(notes, "carol", "*.md")).toHaveLength(count);
  });

  it("looks for a name that starts with a dash", async () => {
    const file = plant("Home/plan.md", "-carol");

    expect(await grepFilesByText(notes, "-carol", "*.md")).toEqual([file]);
  });
});
