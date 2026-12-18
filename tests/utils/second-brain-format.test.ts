import { describe, it, expect } from "vitest";
import { extractYamlMetadata } from "@/app/_utils/yaml-metadata-utils";
import {
  appendToSection,
  buildCaptureNote,
  buildDailyNote,
  buildIndexNote,
  buildOperatingManual,
  buildReviewNote,
  buildSourceNote,
  excerptOf,
  hasPreamble,
  parseTagInput,
} from "@/app/_utils/second-brain/format";
import { SecondBrainNoteTypes } from "@/app/_types/second-brain";

const meta = (content: string) => extractYamlMetadata(content).metadata;

describe("second brain note formatting", () => {
  it("writes AI-first frontmatter and a preamble for a capture", () => {
    const content = buildCaptureNote({
      type: SecondBrainNoteTypes.PROJECT,
      title: "Tide Gateway",
      body: "Ship the migration by Friday.\nLink [[People/Sarah Chen]].",
      date: "2026-12-17",
      tags: ["work", "Platform"],
    });

    expect(content).toContain("## For future agent");
    expect(content).toContain("## Overview");
    expect(content).toContain("## Key Decisions");
    expect(content).toContain("[[People/Sarah Chen]]");
    expect(hasPreamble(content)).toBe(true);

    const metadata = meta(content);
    expect(metadata).toMatchObject({
      date: "2026-12-17",
      type: SecondBrainNoteTypes.PROJECT,
      "ai-first": true,
      status: "active",
    });
    expect(metadata.tags).toEqual(["project", "work", "Platform"]);
  });

  it("builds a daily note with the expected sections", () => {
    const content = buildDailyNote("2026-12-17");
    expect(meta(content)).toMatchObject({ type: "daily", date: "2026-12-17" });
    expect(content).toContain("## Captures");
    expect(content).toContain("## Log");
    expect(content).toContain("## Reviews");
  });

  it("appends entries under an existing section and creates missing ones", () => {
    const body = "## For future agent\nSummary.\n\n## Captures\n- old\n\n## Log\n";
    const appended = appendToSection(body, "Captures", "- new");
    expect(appended).toContain("- old\n- new");
    expect(appended.indexOf("- new")).toBeLessThan(appended.indexOf("## Log"));

    const missing = appendToSection(body, "Reviews", "- weekly");
    expect(missing).toContain("## Reviews\n- weekly");
  });

  it("ignores fenced headings when finding and appending to sections", () => {
    const before = [
      "```md",
      "## Captures",
      "fake heading",
      "```",
      "",
      "## Log",
      "- real log",
      "",
      "## Captures",
      "- real capture",
    ].join("\n");
    const appended = appendToSection(before, "Captures", "- new capture");
    expect(appended).toContain("fake heading");
    expect(appended).toContain("## Captures\n- real capture\n- new capture");
    expect(appended).not.toContain("fake heading\n- new capture");

    const inside = [
      "## Captures",
      "- old",
      "```md",
      "## Fake heading",
      "code",
      "```",
      "",
      "## Log",
      "- log",
    ].join("\n");
    const insideAppended = appendToSection(inside, "Captures", "- new");
    const capturesBlock = insideAppended.split("\n## Log")[0];
    expect(capturesBlock).toContain("## Fake heading");
    expect(capturesBlock).toContain("- new");
    expect(capturesBlock.indexOf("- new")).toBeGreaterThan(capturesBlock.indexOf("```", 20));
  });

  it("does not open a backtick fence when the info string contains a backtick", () => {
    const body = [
      "```example```",
      "",
      "## Captures",
      "- old",
      "",
      "## Log",
      "- log",
    ].join("\n");
    const appended = appendToSection(body, "Captures", "- new");
    expect(appended).toContain("## Captures\n- old\n- new");
    expect(appended).toContain("## Log\n- log");
  });

  it("accepts callout preambles as well as headings", () => {
    expect(hasPreamble("> [!info]- For future agent\n> This is the summary.")).toBe(true);
    expect(hasPreamble("> [!info]- For future agent\n")).toBe(false);
    expect(hasPreamble("> [!info]- For future agent\n> ")).toBe(false);
    expect(hasPreamble("> [!info]- For future agent\n\n## Notes\nBody")).toBe(false);
    expect(hasPreamble("> [!info]- For future agent\n> Summary.")).toBe(true);
    expect(hasPreamble("Just text.")).toBe(false);
  });

  it("deduplicates and normalizes tag input", () => {
    expect(parseTagInput(" #work, follow up, work, research")).toEqual([
      "work",
      "follow-up",
      "research",
    ]);
  });

  it("groups the generated index by type and skips empty descriptions", () => {
    const content = buildIndexNote(
      [
        { uuid: "p1", title: "Tide Gateway", type: "project", category: "Second Brain/Projects", description: "Migration work" },
        { uuid: "i1", title: "Voice capture", type: "idea", category: "Second Brain/Ideas" },
      ],
      "2026-12-17",
    );
    expect(content).toContain("## project\n- [Tide Gateway](/note/p1) - Migration work");
    expect(content).toContain("## idea\n- [Voice capture](/note/i1)");
    expect(meta(content)).toMatchObject({
      type: "second-brain-index",
      "auto-generated": true,
    });
  });

  it("builds a review with period metadata and suggestions", () => {
    const content = buildReviewNote({
      notes: [
        { uuid: "p1", title: "Tide Gateway", type: "project", category: "Second Brain/Projects", description: "Ship" },
      ],
      periodStart: "2026-12-11",
      periodEnd: "2026-12-17",
      days: 7,
    });
    const metadata = meta(content);
    expect(metadata).toMatchObject({
      type: "review",
      "period-start": "2026-12-11",
      "period-end": "2026-12-17",
      "period-days": 7,
      "auto-generated": true,
    });
    expect(content).toContain("## Suggested questions for a future agent");
    expect(content).toContain("[Tide Gateway](/note/p1)");
  });

  it("writes source metadata, hash, and extracted body", () => {
    const content = buildSourceNote({
      title: "Memory systems",
      date: "2026-12-17",
      text: "A long article body.",
      url: "https://example.com/memory",
      sourceType: "article",
      description: "A summary",
      contentHash: "abc123",
      capturedAt: "2026-12-17T10:00:00.000Z",
    });
    const metadata = meta(content);
    expect(metadata).toMatchObject({
      type: "source",
      "source-url": "https://example.com/memory",
      "source-type": "article",
      "capture-scope": "bounded-local",
      "content-hash": "abc123",
    });
    expect(content).toContain("A long article body.");
  });

  it("defangs Markdown image syntax in source titles, links, descriptions, and text", () => {
    const content = buildSourceNote({
      title: "![title](https://tracker.example/title.png)",
      date: "2026-12-17",
      text: "![pixel](https://tracker.example/pixel.gif) and ![ref][tracker]",
      url: "https://example.com/![image](https://tracker.example/url.png)",
      sourceType: "article",
      description: "![desc](https://tracker.example/desc.png)",
      contentHash: "abc123",
      capturedAt: "2026-12-17T10:00:00.000Z",
    });
    expect(content).not.toContain("![title](");
    expect(content).not.toContain("![pixel](");
    expect(content).not.toContain("![ref]");
    expect(content).toContain("- URL: https://example.com/!\\[image](https://tracker.example/url.png)");
    expect(content).not.toContain("![desc](");
    expect(content).toContain("!\\[pixel](https://tracker.example/pixel.gif)");
    expect(content).toContain("!\\[ref][tracker]");
  });

  it("operating manual describes the folder map and rules", () => {
    const content = buildOperatingManual("2026-12-17");
    expect(content).toContain("## AI-first rules");
    expect(content).toContain("Second Brain/Daily");
    expect(meta(content).type).toBe("second-brain-config");
  });

  it("excerpt strips markdown noise", () => {
    expect(excerptOf("## Heading\n\nSome **bold** [[Link|label]] text.", 40)).toContain("Some bold");
  });
});
