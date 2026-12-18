import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import path from "path";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";

const { home, root, session } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();
  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-second-brain-")));
  return { home: previous, root: process.cwd(), session: { username: "alice" } };
});

vi.unmock("fs/promises");
vi.unmock("unified");
vi.unmock("unist-util-visit");

vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@/app/_server/actions/log", () => ({ logContentEvent: vi.fn(), logAudit: vi.fn() }));
vi.mock("@/app/_server/actions/history/repo", () => ({ commitNote: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next-intl/server", () => ({ getTranslations: vi.fn().mockResolvedValue((key: string) => key) }));

vi.mock("@/app/_server/actions/users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_server/actions/users")>()),
  getCurrentUser: async () => ({
    username: session.username,
    isAdmin: false,
    fileRenameMode: "minimal",
    preferredDateFormat: "dd/mm/yyyy",
    preferredTimeFormat: "24-hours",
  }),
  getUsername: async () => session.username,
  canAccessAllContent: async () => false,
}));

import * as brain from "@/app/_server/actions/second-brain/service";
import { SecondBrainNoteTypes } from "@/app/_types/second-brain";
import { DATA_DIR } from "@/app/_consts/files";
import { Modes } from "@/app/_types/enums";

const alice = { username: "alice", isAdmin: false, fileRenameMode: "minimal" } as any;
const notesRoot = path.join(root, DATA_DIR, Modes.NOTES, "alice");
const readNote = (category: string, file: string) =>
  readFileSync(path.join(notesRoot, category, file), "utf-8");

const seedOrphanNote = () => {
  const dir = path.join(notesRoot, "Second Brain", "Ideas");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "Loose thought.md"),
    ["---", "uuid: 11111111-1111-4111-8111-111111111111", "title: Loose thought", "date: 2026-12-17", "type: idea", "tags: [idea]", "ai-first: true", "---", "No preamble here."].join("\n"),
  );
};

describe("second brain filesystem integration", () => {
  beforeEach(() => {
    rmSync(path.join(root, DATA_DIR), { recursive: true, force: true });
    mkdirSync(path.join(root, DATA_DIR, "users"), { recursive: true });
    writeFileSync(
      path.join(root, DATA_DIR, "users", "users.json"),
      JSON.stringify([
        {
          username: "alice",
          passwordHash: "x",
          isAdmin: false,
          preferredDateFormat: "dd/mm/yyyy",
          preferredTimeFormat: "24-hours",
        },
      ]),
    );
    seedOrphanNote();
  });

  afterAll(() => {
    process.chdir(home);
    rmSync(root, { recursive: true, force: true });
  });

  it("initializes real folders and notes on disk", async () => {
    const overview = await brain.initialize(alice);

    expect(overview.initialized).toBe(true);
    expect(existsSync(path.join(notesRoot, "Second Brain", "Daily"))).toBe(true);
    expect(existsSync(path.join(notesRoot, "Second Brain", "Projects"))).toBe(true);
    expect(existsSync(path.join(notesRoot, "Second Brain", "Meta", "Operating Manual.md"))).toBe(true);
    expect(existsSync(path.join(notesRoot, "Second Brain", "Meta", "Index.md"))).toBe(true);
    expect(readNote("Second Brain/Meta", "Operating Manual.md")).toContain("## For future agent");
    expect(readNote("Second Brain/Meta", "Operating Manual.md")).toContain("Second Brain/Daily");
  });

  it("captures a note, links it from daily, and appends on duplicate capture", async () => {
    await brain.initialize(alice);
    const first = await brain.capture(alice, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Tide Gateway",
      body: "Ship the gateway by Friday. Link [[Loose thought]].",
      tags: "work, platform",
    });

    expect(first.note.category).toBe("Second Brain/Projects");
    const noteFile = path.join(notesRoot, "Second Brain", "Projects", "Tide Gateway.md");
    expect(existsSync(noteFile)).toBe(true);
    const content = readFileSync(noteFile, "utf-8");
    expect(content).toContain("## For future agent");
    expect(content).toContain("type: project");
    expect(content).toContain("ai-first: true");
    expect(content).toContain("[[Loose thought]]");
    expect(content).toContain("tags:");

    const daily = readNote("Second Brain/Daily", `${first.daily!.title}.md`);
    expect(daily).toContain("## Captures");
    expect(daily).toContain(`[Tide Gateway](/note/${first.note.uuid}) (project)`);

    const second = await brain.capture(alice, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Tide Gateway",
      body: "Follow-up update.",
    });
    expect(second.note.uuid).toBe(first.note.uuid);
    expect(readFileSync(noteFile, "utf-8")).toContain("## Update");
  });

  it("generates an index and finds notes through real storage", async () => {
    await brain.initialize(alice);
    const idea = await brain.capture(alice, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Voice capture",
      body: "A small idea.",
    });

    const index = await brain.generateIndex(alice);
    const indexFile = readFileSync(path.join(notesRoot, "Second Brain", "Meta", `${index.title}.md`), "utf-8");
    expect(indexFile).toContain(`[Voice capture](/note/${idea.note.uuid})`);
    expect(indexFile).toContain("type: second-brain-index");

    const hits = await brain.find(alice, "voice");
    expect(hits.some((hit) => hit.title === "Voice capture")).toBe(true);
  });

  it("reports the seeded missing preamble in health", async () => {
    const report = await brain.health(alice, "second-brain");
    expect(report.findings.some((finding) => finding.code === "missing-preamble" && finding.noteTitle === "Loose thought")).toBe(true);
  });
});
