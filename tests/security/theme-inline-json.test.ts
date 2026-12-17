import { describe, it, expect } from "vitest";
import { inlineJson, themeInitScript } from "@/app/_consts/themes";

const payload = {
  "evil-theme": {
    name: "</script><script>window.__owned=1</script><!-- & -->",
    icon: "Icon\u2028\u2029",
    colors: { "--background": "1 2 3" },
  },
};

describe("inline theme json", () => {
  it("leaves nothing that can close or comment out the script block", () => {
    const embedded = inlineJson(payload);

    expect(embedded).not.toMatch(/[<>&\u2028\u2029]/);
    expect(embedded).toContain("\\u003c/script\\u003e");
    expect(embedded).toContain("\\u2028\\u2029");
  });

  it("still evaluates to the same themes", () => {
    const script = themeInitScript(inlineJson(payload));
    const literal = script.slice(
      script.indexOf("const customThemes = ") + "const customThemes = ".length,
      script.indexOf(";\n", script.indexOf("const customThemes = ")),
    );

    expect(new Function(`return ${literal}`)()).toEqual(payload);
  });
});
