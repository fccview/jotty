import { describe, it, expect, afterAll, beforeAll, vi } from "vitest";
import os from "os";
import { mockFs } from "../setup";
import path from "path";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import {
  grepExtractFrontmatter,
  grepExtractExcerpt,
} from "@/app/_utils/grep-utils";

beforeAll(async () => {
  const real = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  mockFs.open.mockImplementation(real.open as never);
});

const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "jotty-grep-sed-"));

const notePath = (name: string): string => path.join(tmpRoot, name);

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("grepExtractFrontmatter - sed portability", () => {
  it("reads back sharedWith written into a note's frontmatter (the sharing bug scenario)", async () => {
    const file = notePath("shared.md");
    writeFileSync(
      file,
      [
        "---",
        "uuid: 0798d08a-5750-4035-aa73-4d45e008f3bb",
        "title: dsadsasad",
        "sharedWith: admin1:r",
        "---",
        "dsadddsadsadsa",
        "",
      ].join("\n"),
    );

    const metadata = await grepExtractFrontmatter(file);

    expect(metadata).not.toBeNull();
    expect(metadata?.uuid).toBe("0798d08a-5750-4035-aa73-4d45e008f3bb");
    expect(metadata?.title).toBe("dsadsasad");
    expect(metadata?.sharedWith).toBe("admin1:r");
  });

  it("returns null for a file with no frontmatter", async () => {
    const file = notePath("no-fm.md");
    writeFileSync(file, "Just a body, no frontmatter at all.\n");

    const metadata = await grepExtractFrontmatter(file);

    expect(metadata).toBeNull();
  });

  it("returns null for frontmatter with only the delimiters (no keys)", async () => {
    const file = notePath("empty-fm.md");
    writeFileSync(file, ["---", "---", "body text", ""].join("\n"));

    const metadata = await grepExtractFrontmatter(file);

    expect(metadata).toBeNull();
  });

  it("parses multi-line / nested frontmatter values", async () => {
    const file = notePath("nested.md");
    writeFileSync(
      file,
      [
        "---",
        "uuid: nested-1",
        "tags:",
        "  - work",
        "  - personal",
        "sharedWith: bob:w, carol:d",
        "---",
        "body",
        "",
      ].join("\n"),
    );

    const metadata = await grepExtractFrontmatter(file);

    expect(metadata?.uuid).toBe("nested-1");
    expect(metadata?.tags).toEqual(["work", "personal"]);
    expect(metadata?.sharedWith).toBe("bob:w, carol:d");
  });

  it("does not leak body content into the parsed metadata", async () => {
    const file = notePath("body-leak.md");
    writeFileSync(
      file,
      [
        "---",
        "title: Real Title",
        "---",
        "uuid: should-not-be-parsed",
        "sharedWith: should-not-be-parsed",
        "",
      ].join("\n"),
    );

    const metadata = await grepExtractFrontmatter(file);

    expect(metadata).toEqual({ title: "Real Title" });
    expect(metadata?.uuid).toBeUndefined();
    expect(metadata?.sharedWith).toBeUndefined();
  });
});

describe("grepExtractExcerpt - sed portability", () => {
  it("strips the frontmatter and returns only the body excerpt", async () => {
    const file = notePath("excerpt.md");
    writeFileSync(
      file,
      [
        "---",
        "uuid: excerpt-1",
        "title: Excerpted",
        "sharedWith: admin1:r",
        "---",
        "This is the body that should survive as the excerpt.",
        "",
      ].join("\n"),
    );

    const excerpt = await grepExtractExcerpt(file, 200);

    expect(excerpt).toContain("This is the body that should survive");
    expect(excerpt).not.toContain("sharedWith");
    expect(excerpt).not.toContain("excerpt-1");
  });

  it("strips CRLF frontmatter from excerpts", async () => {
    const file = notePath("crlf.md");
    writeFileSync(file, "---\r\nuuid: x\r\nsharedWith: bob:r, carol:rw\r\n---\r\nhello body\r\n");

    expect(await grepExtractExcerpt(file)).toBe("hello body");
  });

  it("reads frontmatter behind a byte order mark", async () => {
    const file = notePath("bom.md");
    writeFileSync(file, "\uFEFF---\nsharedWith: none\n---\nbody\n");

    expect((await grepExtractFrontmatter(file))?.sharedWith).toBe("none");
  });

  it("returns the whole body when there is no frontmatter", async () => {
    const file = notePath("excerpt-no-fm.md");
    writeFileSync(file, "No frontmatter here, just text.\n");

    const excerpt = await grepExtractExcerpt(file, 200);

    expect(excerpt).toContain("No frontmatter here, just text.");
  });

  it("keeps text between horizontal rules in the body", async () => {
    const file = notePath("excerpt-rules.md");
    writeFileSync(
      file,
      ["---", "uuid: excerpt-rules", "---", "---", "", "Note: buy milk", "", "---", "", "rest of note", ""].join("\n"),
    );

    const excerpt = await grepExtractExcerpt(file, 200);

    expect(excerpt).toContain("Note: buy milk");
    expect(excerpt).toContain("rest of note");
    expect(excerpt).not.toContain("excerpt-rules");
  });

  it("keeps ruled text at the top of a file that has no frontmatter", async () => {
    const file = notePath("excerpt-ruled-no-fm.md");
    writeFileSync(file, "---\n\nNote: buy milk\n\n---\n\nrest of note\n");

    const excerpt = await grepExtractExcerpt(file, 200);

    expect(excerpt).toContain("Note: buy milk");
    expect(excerpt).toContain("rest of note");
  });

  it("strips a frontmatter block that opens with a blank line when it holds Jotty keys", async () => {
    const file = notePath("excerpt-loose-fm.md");
    writeFileSync(file, "---\n\nuuid: loose-1\ntitle: Loose\n---\nloose body\n");

    const excerpt = await grepExtractExcerpt(file, 200);

    expect(excerpt).toBe("loose body");
  });
});
