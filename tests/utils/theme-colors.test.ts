import { describe, it, expect } from "vitest";
import {
  cleanColors,
  completePalette,
  contrastRatio,
  generatePalette,
  readableOn,
  sameColors,
  toTriplet,
  tripletToHex,
} from "@/app/_utils/theme-colors";
import { themeIdFor } from "@/app/_utils/theme-ids";
import { TEXT_CONTRAST, THEME_TOKENS, ThemeVar } from "@/app/_consts/theme-studio";

describe("toTriplet", () => {
  it("reads hex, triplets and rgb()", () => {
    expect(toTriplet("#fff")).toBe("255 255 255");
    expect(toTriplet("282A36")).toBe("40 42 54");
    expect(toTriplet("40 42 54")).toBe("40 42 54");
    expect(toTriplet("40,42,54")).toBe("40 42 54");
    expect(toTriplet("rgb(40, 42, 54)")).toBe("40 42 54");
    expect(toTriplet("rgb(40 42 54 / 0.5)")).toBe("40 42 54");
  });

  it("rejects anything else", () => {
    ["", "red", "#12", "300 0 0", "var(--x)", "1 2 3; } body {", undefined, null].forEach((value) =>
      expect(toTriplet(value)).toBeNull(),
    );
  });

  it("round trips through hex", () => {
    expect(tripletToHex("40 42 54")).toBe("#282a36");
    expect(toTriplet(tripletToHex("7 8 9"))).toBe("7 8 9");
  });
});

describe("contrast", () => {
  it("matches the WCAG extremes", () => {
    expect(contrastRatio("0 0 0", "255 255 255")).toBeCloseTo(21, 0);
    expect(contrastRatio("10 10 10", "10 10 10")).toBe(1);
  });

  it("keeps a readable colour and nudges an unreadable one", () => {
    expect(readableOn("255 255 255", "20 20 20")).toBe("20 20 20");
    const nudged = readableOn("255 255 255", "200 200 255");
    expect(contrastRatio(nudged, "255 255 255")).toBeGreaterThanOrEqual(TEXT_CONTRAST);
  });
});

describe("generatePalette", () => {
  it.each([
    ["dark", { background: "26 27 38", foreground: "120 120 130", primary: "125 207 255" }],
    ["light", { background: "250 250 250", foreground: "200 200 200", primary: "255 230 0" }],
  ])("fills every token readably on a %s background", (_, seeds) => {
    const palette = generatePalette(seeds);

    THEME_TOKENS.forEach(({ name, on, minContrast = TEXT_CONTRAST }) => {
      expect(toTriplet(palette[name])).toBe(palette[name]);
      if (name === ThemeVar.PRIMARY || !on) return;
      expect(contrastRatio(palette[name], palette[on])).toBeGreaterThanOrEqual(minContrast);
    });
    expect(palette[ThemeVar.BACKGROUND]).toBe(seeds.background);
    expect(palette[ThemeVar.PRIMARY]).toBe(seeds.primary);
  });
});

describe("cleanColors", () => {
  it("keeps known variables with valid colours only", () => {
    expect(cleanColors({ "--background": "#000", "--nope": "1 2 3", "--border": "oops" })).toEqual({
      "--background": "0 0 0",
    });
  });

  it("compares palettes by value", () => {
    expect(sameColors({ [ThemeVar.CARD]: "1 2 3" }, { [ThemeVar.CARD]: "1 2 3" })).toBe(true);
    expect(sameColors({ [ThemeVar.CARD]: "1 2 3" }, {})).toBe(false);
  });
});

describe("themeIdFor", () => {
  it("slugs names into safe class names", () => {
    expect(themeIdFor("Late Night Café!", new Set())).toBe("late-night-cafe");
    expect(themeIdFor("밤", new Set())).toBe("theme");
    expect(themeIdFor("__proto__", new Set())).toBe("proto");
  });

  it("steps around taken ids", () => {
    expect(themeIdFor("Nord", new Set(["nord", "nord-2"]))).toBe("nord-3");
  });
});

describe("completePalette", () => {
  it("keeps given colours and fills the missing tokens", () => {
    const palette = completePalette({ [ThemeVar.BACKGROUND]: "0 0 0", [ThemeVar.CARD]: "1 2 3" });

    expect(palette[ThemeVar.CARD]).toBe("1 2 3");
    expect(Object.keys(palette)).toHaveLength(THEME_TOKENS.length);
    THEME_TOKENS.forEach(({ name }) => expect(toTriplet(palette[name])).toBe(palette[name]));
  });
});
