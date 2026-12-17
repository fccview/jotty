import { describe, it, expect } from "vitest";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { isImeComposing } from "@/app/_utils/keyboard-utils";

const native = (init: Partial<KeyboardEvent>) =>
  ({ key: "Enter", isComposing: false, keyCode: 13, ...init }) as KeyboardEvent;

const synthetic = (init: Partial<KeyboardEvent>) =>
  ({ key: "Enter", nativeEvent: native(init) }) as unknown as ReactKeyboardEvent;

describe("isImeComposing", () => {
  it("is true while an IME composition is open", () => {
    expect(isImeComposing(native({ isComposing: true }))).toBe(true);
    expect(isImeComposing(synthetic({ isComposing: true }))).toBe(true);
  });

  it("is true for the Safari commit Enter that reports keyCode 229", () => {
    expect(isImeComposing(native({ keyCode: 229 }))).toBe(true);
    expect(isImeComposing(synthetic({ keyCode: 229 }))).toBe(true);
  });

  it("is false for a plain Enter", () => {
    expect(isImeComposing(native({}))).toBe(false);
    expect(isImeComposing(synthetic({}))).toBe(false);
  });
});
