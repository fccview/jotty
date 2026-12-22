import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "os";
import path from "path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs";

vi.unmock("fs/promises");

import { EXPORT_TEMP_DIR } from "@/app/_consts/files";
import { exportName } from "@/app/_server/actions/export/naming";
import { EXPORT_KEEP_MS, holdExport, sweepExports } from "@/app/_server/actions/export/sweeper";

const ROOT = mkdtempSync(path.join(os.tmpdir(), "jotty-sweep-"));
const EXPORTS = path.join(ROOT, EXPORT_TEMP_DIR);
const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(ROOT);
const HOUR = 60 * 60 * 1000;

const plant = (name: string, age: number, dir = EXPORTS): string => {
  const file = path.join(dir, name);
  const when = new Date(Date.now() - age);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, "zip");
  utimesSync(file, when, when);
  return file;
};

beforeEach(() => {
  rmSync(path.join(ROOT, "data"), { recursive: true, force: true });
});

afterAll(() => {
  cwdSpy.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

describe("old export cleanup", () => {
  const OLD = EXPORT_KEEP_MS + HOUR;

  it("does nothing when there is no export folder", async () => {
    await expect(sweepExports()).resolves.toBeUndefined();
    expect(existsSync(EXPORTS)).toBe(false);
  });

  it.each([
    exportName("all_checklists_notes"),
    exportName("all_users_data"),
    exportName("whole_data_folder"),
    exportName("alice_content"),
    "whole_data_folder_1700000000000.zip",
  ])("removes %s once it is past its keep time", async (name) => {
    const file = plant(name, OLD);
    await sweepExports();
    expect(existsSync(file)).toBe(false);
  });

  it("keeps an export that is still within its keep time", async () => {
    const file = plant(exportName("whole_data_folder"), EXPORT_KEEP_MS - HOUR);
    await sweepExports();
    expect(existsSync(file)).toBe(true);
  });

  it("keeps an export while it is being written or downloaded", async () => {
    const name = exportName("alice_content");
    const file = plant(name, OLD);

    await holdExport(name, sweepExports);
    expect(existsSync(file)).toBe(true);

    await sweepExports();
    expect(existsSync(file)).toBe(false);
  });

  it("leaves everything it did not generate alone", async () => {
    const folder = path.join(EXPORTS, exportName("bob_content"));
    const kept = [
      plant("backup.zip", OLD),
      plant("whole_data_folder.zip", OLD),
      plant("notes.md", OLD),
      plant("plan.md", OLD, folder),
      plant(exportName("alice_content"), OLD, path.join(ROOT, "data", "notes", "alice")),
    ];

    await sweepExports();

    expect(kept.filter((file) => !existsSync(file))).toEqual([]);
  });
});
