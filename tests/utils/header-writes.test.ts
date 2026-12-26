import { describe, it, expect } from "vitest";
import yaml from "js-yaml";
import {
  extractYamlMetadata,
  generateYamlFrontmatter,
  strayMeta,
  underHeader,
  updateYamlMetadata,
} from "@/app/_utils/yaml-metadata-utils";
import { stampedContent } from "@/app/_server/actions/lib/stamp-uuid";

const UUID = "12121212-1212-4212-8212-121212121212";

const nested = (depth: number, wide = 9): string => {
  const lines = [`a0: &a0 [${Array(wide).fill("x").join(",")}]`];
  for (let level = 1; level <= depth; level += 1) {
    lines.push(`a${level}: &a${level} [${Array(wide).fill(`*a${level - 1}`).join(",")}]`);
  }
  return lines.join("\n");
};

const loaded = (header: string) => extractYamlMetadata(`---\n${header}\n---\nbody`).metadata;

const timed = (work: () => void): number => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

const ORDINARY: Record<string, string> = {
  plain: `uuid: ${UUID}\ntitle: Plan\ntags:\n  - work`,
  "an anchor used twice": "base: &b {x: 1, y: [2, 3]}\ncopy: *b\nagain: *b",
  "a merge key": "base: &b {x: 1}\ncopy:\n  <<: *b\n  z: 2",
  dates: "date: 2024-01-01\nwhen: 2024-01-01T10:00:00Z",
  "nulls and empties": "a:\nb: ~\nc: []\nd: {}\ne: ''",
  "odd keys": "'---': rule\n'? x': y\n'<<': kept\n'': nameless\n__proto__: 1\n12: number",
  "text that looks like a header": 'note: "one\\n---\\nuuid: x\\n---\\ntwo"\n',
  "binary and sets": "bin: !!binary aGVsbG8=\nset: !!set {a, b}",
  "emoji and control characters": 'icon: "\\u2603 \\U0001F600 \\u0007"',
  "half migrated": "checklistType: task\nsharedWith: bob:rw, public:r\nisTask: true",
  "a long list": `items: [${Array.from({ length: 20000 }, (_, index) => index).join(",")}]`,
};

describe("writing a header", () => {
  it.each(Object.entries(ORDINARY))("writes %s the way it always did", (_name, header) => {
    const metadata = loaded(header);
    expect(Object.keys(metadata).length).toBeGreaterThan(0);

    const written = generateYamlFrontmatter(metadata);

    expect(written).toBe(`---\n${yaml.dump(metadata, { indent: 2, lineWidth: -1, noRefs: true })}---\n`);
    expect(extractYamlMetadata(`${written}body`).contentWithoutMetadata).toBe("body");
  });

  it("writes nothing when there is nothing to write", () => {
    expect(generateYamlFrontmatter({})).toBe("");
  });

  it("leaves out a field without a value", () => {
    expect(generateYamlFrontmatter({ title: "Plan", category: undefined })).toBe("---\ntitle: Plan\n---\n");
  });

  it("refuses a header it cannot write back", () => {
    expect(() => generateYamlFrontmatter({ uuid: UUID, ...loaded("foo: &x [*x]") })).toThrow();
    expect(() => generateYamlFrontmatter({ uuid: UUID, ...loaded("foo: &x {again: *x}") })).toThrow();
    expect(() => generateYamlFrontmatter({ uuid: UUID, when: new Date("never") })).toThrow();
  });

  it("refuses a header that grows out of hand, without the wait", () => {
    const metadata = strayMeta(loaded(nested(6)))!;
    expect(timed(() => expect(() => generateYamlFrontmatter(metadata)).toThrow())).toBeLessThan(100);
  });

  it("refuses one long text repeated too often, without the wait", () => {
    const header = `a: &a ${"x".repeat(100_000)}\nb: [${Array(5000).fill("*a").join(",")}]`;
    const metadata = loaded(header);
    expect(timed(() => expect(() => generateYamlFrontmatter(metadata)).toThrow())).toBeLessThan(100);
  });

  it("refuses a wide list repeated too often, without the wait", () => {
    const wide = Array(20_000).fill("x").join(",");
    const metadata = loaded(`a: &a [${wide}]\nb: [${Array(20_000).fill("*a").join(",")}]`);
    expect(timed(() => expect(() => generateYamlFrontmatter(metadata)).toThrow())).toBeLessThan(100);
  });

  it.each([
    ["a text of many lines", `"${"x\\n".repeat(25_000)}"`, 50],
    ["a text of many lines, more often", `"${"x\\n".repeat(25_000)}"`, 190],
    ["binary", `!!binary ${"QUFB".repeat(25_000)}`, 120],
  ])("refuses %s repeated deep down, without the wait", (_label, value, times) => {
    const deep = "[".repeat(90) + Array(times).fill("*t").join(",") + "]".repeat(90);
    const metadata = loaded(`t: &t ${value}\ndeep: ${deep}`);
    expect(metadata.deep).toBeDefined();

    expect(timed(() => expect(() => generateYamlFrontmatter(metadata)).toThrow())).toBeLessThan(300);
  });

  it("still writes a long text of many lines", () => {
    const text = "one line\n".repeat(50_000);
    const written = generateYamlFrontmatter({ note: { text } });
    expect((extractYamlMetadata(written).metadata.note as { text: string }).text).toBe(text);
  });

  it("refuses a header it could write but not read again", () => {
    const steps = Array.from({ length: 6 }, (_, step) => {
      const inner = step ? `*s${step - 1}` : "x";
      return `s${step}: &s${step} ${"[".repeat(60)}${inner}${"]".repeat(60)}`;
    });
    const metadata = loaded(steps.join("\n"));
    expect(Object.keys(metadata)).toHaveLength(6);

    expect(() => generateYamlFrontmatter(metadata)).toThrow();
  });
});

describe("taking the last field out of a header", () => {
  it("keeps the text below it as text", () => {
    const text = `---\nuuid: ${UUID}\n---\nhello`;

    const updated = underHeader("", text);

    expect(extractYamlMetadata(updated)).toEqual({ metadata: { tags: [] }, contentWithoutMetadata: text });
  });

  it("still lets the file get its own uuid afterwards", () => {
    const own = "34343434-3434-4434-8434-343434343434";
    const updated = underHeader("", `---\nuuid: ${UUID}\n---\nhello`);

    const stamped = stampedContent(updated, own);

    expect(extractYamlMetadata(stamped!).metadata.uuid).toBe(own);
  });

  it("adds nothing when the text below is ordinary", () => {
    expect(updateYamlMetadata("hello", {}, false)).toBe("hello");
    expect(updateYamlMetadata("---\n\nhello\n\n---\nmore", {}, false)).toBe("---\n\nhello\n\n---\nmore");
  });
});
