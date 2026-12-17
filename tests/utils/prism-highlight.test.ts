import { describe, it, expect, vi } from "vitest";
import { highlight } from "@/app/_utils/prism-utils";

const MARKER = '<img src=x onerror="window.pwned=1">';

describe("prism highlight", () => {
  it("escapes code when a grammar blows the stack", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const html = highlight("smarty", `${MARKER}\n${"{a}".repeat(20000)}`);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    warn.mockRestore();
  });

  it("escapes code in a language prism does not know", () => {
    expect(highlight("notalang", MARKER)).toBe(
      '&lt;img src=x onerror="window.pwned=1"&gt;',
    );
  });

  it("still highlights ordinary code", () => {
    const html = highlight("javascript", "const a = 1 < 2;");
    expect(html).toContain('class="token keyword"');
    expect(html).toContain("&lt;");
  });
});
