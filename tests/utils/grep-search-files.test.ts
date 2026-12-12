import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import os from "os";
import path from "path";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { grepSearchFiles } from "@/app/_utils/grep-utils";

const ROOT = mkdtempSync(path.join(os.tmpdir(), "jotty-grep-files-"));
const note = (name: string) => path.join(ROOT, name);

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("grepSearchFiles", () => {
  beforeEach(() => {
    writeFileSync(note("restic.md"), "---\ntitle: Restic\n---\nrestic to the nas\n");
    writeFileSync(note("other.md"), "---\ntitle: Other\n---\nnothing here\n");
  });

  it("only searches the files it is given", async () => {
    const hits = await grepSearchFiles([note("other.md")], "restic");
    expect(hits).toEqual([]);
  });

  it("keeps the matches when one of the files is gone", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const hits = await grepSearchFiles([note("restic.md"), note("vanished.md")], "restic");
    expect(hits.map((hit) => hit.id)).toEqual(["restic"]);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
