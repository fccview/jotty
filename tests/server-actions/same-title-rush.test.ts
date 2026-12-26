import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "os";
import path from "path";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "fs";

vi.unmock("fs/promises");
vi.unmock("fs");
vi.unmock("@/app/_utils/markdown-utils");
vi.unmock("@/app/_utils/checklist-utils");

const ROOT = mkdtempSync(path.join(os.tmpdir(), "jotty-rush-"));
const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(ROOT);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/history/repo", () => ({ commitNote: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/app/_server/actions/log", () => ({ logContentEvent: vi.fn(), logAudit: vi.fn() }));
vi.mock("@/app/_server/actions/relations/tracking", () => ({
  trackItemWrite: vi.fn(),
  trackItemDelete: vi.fn(),
  trackMove: vi.fn(),
}));

import { makeNote } from "@/app/_server/actions/note/creator";
import { makeList } from "@/app/_server/actions/checklist/creator";
import { inFolder } from "@/app/_server/actions/lib/folder-lane";
import { createFormData } from "../setup";
import type { SanitisedUser } from "@/app/_types";

const RUSH = 12;
const actor = { username: "alice", isAdmin: false } as SanitisedUser;

const filed = (folder: string): string[] => {
  const home = path.join(ROOT, "data", folder, "alice");
  return readdirSync(home, { recursive: true, encoding: "utf-8" })
    .filter((name) => name.endsWith(".md"))
    .map((name) => readFileSync(path.join(home, name), "utf-8"));
};

const rush = <T>(task: () => Promise<T>) => Promise.all(Array.from({ length: RUSH }, task));

describe("a crowd asking for the same title", () => {
  beforeEach(() => {
    cwdSpy.mockReturnValue(ROOT);
  });

  afterAll(() => {
    cwdSpy.mockRestore();
    rmSync(ROOT, { recursive: true, force: true });
  });

  it("keeps every note", async () => {
    const made = await rush(() => makeNote(actor, createFormData({ title: "Same", content: "x", category: "Uncategorized" })));
    expect(made.map(({ error }) => error)).toEqual(Array(RUSH).fill(undefined));

    const files = filed("notes");
    expect(files).toHaveLength(RUSH);
    made.forEach(({ data }) => expect(files.some((file) => file.includes(data!.uuid!))).toBe(true));
  });

  it("keeps every checklist", async () => {
    const made = await rush(() => makeList(actor, createFormData({ title: "Same" })));

    const files = filed("checklists");
    expect(files).toHaveLength(RUSH);
    made.forEach(({ data }) => expect(files.some((file) => file.includes(data!.uuid!))).toBe(true));
  });

  it("queues errands for one folder however its path is spelled", async () => {
    const order: string[] = [];
    const slow = inFolder("data/notes/Alice", async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push("first");
    });
    const quick = inFolder(path.join(ROOT, "data/notes/alice/"), async () => {
      order.push("second");
    });

    await Promise.all([slow, quick]);
    expect(order).toEqual(["first", "second"]);
  });
});
