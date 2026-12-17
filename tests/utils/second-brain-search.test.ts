import { describe, it, expect } from "vitest";
import { searchSecondBrainNotes } from "@/app/_utils/second-brain/search";
import { SecondBrainNoteTypes, type SecondBrainNote } from "@/app/_types/second-brain";

const note = (overrides: Partial<SecondBrainNote>): SecondBrainNote => ({
  uuid: crypto.randomUUID(),
  title: "Note",
  category: "Second Brain/Ideas",
  content: "",
  tags: [],
  extraMetadata: { type: SecondBrainNoteTypes.IDEA },
  createdAt: "2026-12-17T10:00:00.000Z",
  updatedAt: "2026-12-17T10:00:00.000Z",
  ...overrides,
});

describe("second brain search", () => {
  it("requires at least two characters", () => {
    const notes = [note({ title: "Alpha" })];
    expect(searchSecondBrainNotes(notes, "a")).toEqual([]);
    expect(searchSecondBrainNotes(notes, "  ")).toEqual([]);
  });

  it("ranks title matches above body-only matches", () => {
    const titleHit = note({
      uuid: "title",
      title: "Tide Gateway",
      category: "Second Brain/Projects",
      extraMetadata: { type: SecondBrainNoteTypes.PROJECT },
    });
    const bodyHit = note({
      uuid: "body",
      title: "Meeting notes",
      content: "We discussed the tide gateway migration.",
    });

    const hits = searchSecondBrainNotes([bodyHit, titleHit], "tide gateway");
    expect(hits.map((hit) => hit.uuid)).toEqual(["title", "body"]);
    expect(hits[0].type).toBe("project");
  });

  it("returns context around the match and skips encrypted notes", () => {
    const notes = [
      note({
        uuid: "match",
        title: "Memory",
        content: "A long introduction. The important phrase is persistent memory for agents. More text follows.",
      }),
      note({ uuid: "secret", title: "Memory secret", content: "persistent memory", encrypted: true }),
    ];

    const hits = searchSecondBrainNotes(notes, "persistent memory");
    expect(hits).toHaveLength(1);
    expect(hits[0].excerpt?.toLowerCase()).toContain("persistent memory");
  });
});
