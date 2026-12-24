// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { freshSave } from "./harness";

const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``;

describe("code that starts with a blank line", () => {
  it.each([
    ["one blank line", fence("js", "\nlet a")],
    ["two blank lines", fence("", "\n\nlet a")],
    ["nothing but blank lines", fence("js", "\n")],
    ["a diagram", fence("mermaid", "\ngraph LR")],
    ["a diagram in a list", `- a\n\n  \`\`\`mermaid\n\n  graph LR\n  \`\`\``],
    ["no blank line", fence("js", "let a")],
  ])("keeps %s", (_name, markdown) => {
    expect(freshSave(markdown)).toBe(markdown);
  });
});
