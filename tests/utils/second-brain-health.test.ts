import { describe, it, expect } from "vitest";
import { analyzeSecondBrainHealth } from "@/app/_utils/second-brain/health";
import { SecondBrainNoteTypes, type SecondBrainNote } from "@/app/_types/second-brain";

const note = (overrides: Partial<SecondBrainNote>): SecondBrainNote => ({
  uuid: crypto.randomUUID(),
  title: "Note",
  category: "Second Brain/Ideas",
  content: "## For future agent\nA useful summary.\n\n## Idea\nBody",
  tags: ["idea"],
  extraMetadata: { date: "2026-12-17", type: SecondBrainNoteTypes.IDEA, "ai-first": true },
  createdAt: "2026-12-17T10:00:00.000Z",
  updatedAt: "2026-12-17T10:00:00.000Z",
  ...overrides,
});

describe("second brain health", () => {
  it("reports missing preamble and frontmatter fields", () => {
    const report = analyzeSecondBrainHealth([
      note({
        title: "Bare note",
        content: "Just a body.",
        tags: [],
        extraMetadata: {},
      }),
    ]);

    expect(report.findings.some((finding) => finding.code === "missing-fields")).toBe(true);
    expect(report.findings.some((finding) => finding.code === "missing-preamble")).toBe(true);
    expect(
      report.findings.find((finding) => finding.code === "missing-fields")?.messageKey,
    ).toBe("health.findings.missingFields");
    expect(report.summary.warnings).toBeGreaterThanOrEqual(2);
  });

  it("finds wanted notes and missing attachments", () => {
    const report = analyzeSecondBrainHealth([
      note({
        content: "## For future agent\nSummary.\n\nLinks [[People/Sarah Chen]] and [[diagram.png]].",
      }),
    ]);

    expect(report.findings.some((finding) => finding.code === "wanted-note" && finding.target === "People/Sarah Chen")).toBe(true);
    expect(report.findings.some((finding) => finding.code === "missing-attachment")).toBe(true);
  });

  it("treats resolved wikilinks as connected and not orphaned", () => {
    const target = note({ uuid: "target", title: "Sarah Chen", category: "Second Brain/People", tags: ["person"] });
    const source = note({
      uuid: "source",
      title: "Tide Gateway",
      category: "Second Brain/Projects",
      extraMetadata: { date: "2026-12-17", type: SecondBrainNoteTypes.PROJECT, "ai-first": true },
      content: "## For future agent\nSummary.\n\nWorks with [[Sarah Chen]].",
    });

    const report = analyzeSecondBrainHealth([source, target]);
    expect(report.findings.some((finding) => finding.code === "wanted-note")).toBe(false);
    expect(report.findings.some((finding) => finding.code === "orphan" && finding.noteUuid === "source")).toBe(false);
  });

  it("does not report the target as an orphan when the target is scanned before its source", () => {
    const target = note({
      uuid: "target",
      title: "Sarah Chen",
      category: "Second Brain/People",
      tags: ["person"],
      updatedAt: "2026-12-18T00:00:00.000Z",
    });
    const source = note({
      uuid: "source",
      title: "Tide Gateway",
      category: "Second Brain/Projects",
      extraMetadata: { date: "2026-12-17", type: SecondBrainNoteTypes.PROJECT, "ai-first": true },
      content: "## For future agent\nSummary.\n\nWorks with [[Sarah Chen]].",
      updatedAt: "2026-12-17T00:00:00.000Z",
    });

    const report = analyzeSecondBrainHealth([target, source]);
    expect(report.findings.some((finding) => finding.code === "orphan" && finding.noteUuid === "target")).toBe(false);
  });

  it("finds duplicate titles, invalid tags, template leftovers, and fenced frontmatter", () => {
    const report = analyzeSecondBrainHealth([
      note({ title: "Same", extraMetadata: { date: "2026-12-17", type: "idea", "ai-first": true } }),
      note({ title: "same", extraMetadata: { date: "2026-12-17", type: "idea", "ai-first": true } }),
      note({
        title: "Broken",
        tags: ["has space", "123"],
        content: "```markdown\n---\ntype: idea\n---\nBody {{title}}",
        extraMetadata: {},
      }),
    ]);

    expect(report.findings.some((finding) => finding.code === "duplicate-title")).toBe(true);
    expect(report.findings.some((finding) => finding.code === "invalid-tag")).toBe(true);
    expect(report.findings.some((finding) => finding.code === "code-fence-wrapped")).toBe(true);
    expect(report.findings.some((finding) => finding.code === "template-leftover")).toBe(true);
  });

  it("skips encrypted notes and restricts the default scope to Second Brain", () => {
    const report = analyzeSecondBrainHealth([
      note({ title: "Secret", uuid: "secret", encrypted: true, content: "cipher", tags: [], extraMetadata: {} }),
      note({ title: "Clean", uuid: "clean" }),
      note({ title: "Regular note", category: "Work", content: "No preamble", tags: [], extraMetadata: {} }),
    ]);

    expect(report.summary.scanned).toBe(1);
    expect(report.findings.some((finding) => finding.noteTitle === "Secret")).toBe(false);
    expect(report.findings.some((finding) => finding.noteTitle === "Clean")).toBe(true);
    expect(report.findings.some((finding) => finding.noteTitle === "Regular note")).toBe(false);
  });

  it("can scan all notes and report code fence issues outside the workspace", () => {
    const report = analyzeSecondBrainHealth(
      [
        note({
          title: "Regular note",
          category: "Work",
          content: "```markdown\n---\nfoo: bar\n---\nBody",
          tags: [],
          extraMetadata: {},
        }),
      ],
      { scope: "all" },
    );

    expect(report.summary.scanned).toBe(1);
    expect(report.findings.some((finding) => finding.code === "code-fence-wrapped")).toBe(true);
  });
});
