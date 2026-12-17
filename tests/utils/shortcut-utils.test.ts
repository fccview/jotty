import { describe, it, expect } from "vitest";
import { SHORTCUTS } from "@/app/_consts/shortcuts";
import { ShortcutId, ShortcutRefusal } from "@/app/_types/shortcuts";
import {
  clashOf,
  comboFromEvent,
  comboKeys,
  comboLabel,
  isVacated,
  matchesCombo,
  parseCombo,
  resolveBindings,
  usableOverrides,
  verdictOf,
  withBinding,
} from "@/app/_utils/shortcut-utils";
import { settingErrorOf } from "@/app/_schemas/setting-checks";
import en from "@/app/_translations/en.json";

const press = (
  code: string,
  key: string,
  keys: Partial<Record<"meta" | "ctrl" | "alt" | "shift" | "altGraph", boolean>> = {},
) => ({
  code,
  key,
  metaKey: !!keys.meta,
  ctrlKey: !!keys.ctrl,
  altKey: !!keys.alt,
  shiftKey: !!keys.shift,
  getModifierState: (name: string) => name === "AltGraph" && !!keys.altGraph,
});

const defaults = resolveBindings();

describe("shortcut combos", () => {
  it("reads Cmd on a Mac and Ctrl everywhere else as Mod", () => {
    expect(comboFromEvent(press("Enter", "Enter", { meta: true }), true)).toBe("Mod+Enter");
    expect(comboFromEvent(press("Enter", "Enter", { ctrl: true }), false)).toBe("Mod+Enter");
  });

  it("refuses to record a modifier the binding cannot hold", () => {
    expect(comboFromEvent(press("KeyJ", "j", { meta: true, ctrl: true }), true)).toBeNull();
    expect(comboFromEvent(press("Enter", "Enter", { ctrl: true }), true)).toBeNull();
    expect(comboFromEvent(press("KeyJ", "j", { ctrl: true, meta: true }), false)).toBeNull();
  });

  it("does not let the other platform's modifier sneak into a match", () => {
    const jump = parseCombo("Mod+KeyJ")!;
    expect(matchesCombo(press("KeyJ", "j", { meta: true }), jump, true)).toBe(true);
    expect(matchesCombo(press("KeyJ", "j", { meta: true, ctrl: true }), jump, true)).toBe(false);
    expect(matchesCombo(press("KeyJ", "j", { ctrl: true }), jump, false)).toBe(true);
    expect(matchesCombo(press("KeyJ", "j", { ctrl: true, meta: true }), jump, false)).toBe(false);
  });

  it("lets AltGr type its character instead of firing a shortcut", () => {
    const polishC = press("KeyC", "ć", { ctrl: true, alt: true, altGraph: true });
    expect(matchesCombo(polishC, parseCombo("Mod+Alt+KeyC")!, false)).toBe(false);
    expect(comboFromEvent(polishC, false)).toBeNull();
    const germanSquared = press("Digit2", "²", { ctrl: true, alt: true, altGraph: true });
    expect(matchesCombo(germanSquared, parseCombo("Mod+Alt+Digit2")!, false)).toBe(false);
    const deadTilde = press("Digit2", "Dead", { ctrl: true, alt: true, altGraph: true });
    expect(matchesCombo(deadTilde, parseCombo("Mod+Alt+Digit2")!, false)).toBe(false);
    const noAltGrCharacter = press("Digit1", "1", { ctrl: true, alt: true, altGraph: true });
    expect(matchesCombo(noAltGrCharacter, parseCombo("Mod+Alt+Digit1")!, false)).toBe(true);
    const plainCtrlAlt = press("KeyC", "c", { ctrl: true, alt: true });
    expect(matchesCombo(plainCtrlAlt, parseCombo("Mod+Alt+KeyC")!, false)).toBe(true);
  });

  it("writes modifiers in one order however they were pressed", () => {
    expect(comboFromEvent(press("KeyS", "S", { shift: true, alt: true, ctrl: true }), false)).toBe(
      "Mod+Alt+Shift+KeyS",
    );
  });

  it("ignores a bare modifier while the user is still holding keys", () => {
    expect(comboFromEvent(press("ShiftLeft", "Shift", { shift: true }), false)).toBeNull();
    expect(comboFromEvent(press("MetaLeft", "Meta", { meta: true }), true)).toBeNull();
  });

  it("matches only the exact modifiers", () => {
    const save = parseCombo("Mod+Shift+KeyS")!;
    expect(matchesCombo(press("KeyS", "S", { ctrl: true, shift: true }), save, false)).toBe(true);
    expect(matchesCombo(press("KeyS", "s", { ctrl: true }), save, false)).toBe(false);
    expect(matchesCombo(press("KeyS", "S", { ctrl: true, shift: true, alt: true }), save, false)).toBe(false);
  });

  it("follows the letter on the user's layout, not the physical key", () => {
    const dvorakCopy = press("KeyI", "c", { ctrl: true });
    expect(matchesCombo(dvorakCopy, parseCombo("Mod+KeyI")!, false)).toBe(false);
    expect(matchesCombo(dvorakCopy, parseCombo("Mod+KeyC")!, false)).toBe(true);
    expect(comboFromEvent(dvorakCopy, false)).toBe("Mod+KeyC");
  });

  it("falls back to the physical key when Option turns the letter into a symbol", () => {
    expect(comboFromEvent(press("KeyC", "ç", { meta: true, alt: true }), true)).toBe("Mod+Alt+KeyC");
    expect(comboFromEvent(press("Digit1", "¡", { meta: true, alt: true }), true)).toBe("Mod+Alt+Digit1");
  });

  it("refuses junk instead of guessing", () => {
    expect(parseCombo("Mod+Mod+KeyS")).toBeNull();
    expect(parseCombo("Hyper+KeyS")).toBeNull();
    expect(parseCombo("Mod+Escape")).toBeNull();
    expect(parseCombo(42)).toBeNull();
  });

  it("labels combos the way each platform writes them", () => {
    expect(comboLabel("Mod+Shift+KeyS", true)).toBe("⇧⌘S");
    expect(comboLabel("Mod+Shift+KeyS", false)).toBe("Ctrl+Shift+S");
    expect(comboLabel("Mod+Alt+ArrowLeft", false)).toBe("Ctrl+Alt+Left");
    expect(comboKeys("Mod+Alt+Shift+KeyN", true)).toEqual(["⌘ Cmd", "Shift", "⌥ Option", "N"]);
    expect(comboKeys("Mod+Alt+Shift+KeyN", false)).toEqual(["Ctrl", "Shift", "Alt", "N"]);
  });
});

describe("shortcut bindings", () => {
  it("ships defaults the browser lets a page use", () => {
    for (const id of Object.values(ShortcutId)) {
      expect(verdictOf(id, SHORTCUTS[id].combo, defaults)).toBeNull();
    }
  });

  it("ships defaults that never clash with each other", () => {
    Object.values(ShortcutId).forEach((id) => {
      expect(clashOf(id, defaults[id], defaults)).toBeUndefined();
    });
  });

  it("falls back to the default for unknown ids and broken combos from an old or hand edited file", () => {
    const bindings = resolveBindings({
      [ShortcutId.SAVE_NOTE]: "Mod+Enter",
      [ShortcutId.BOLD]: "not a combo",
      retired: "Mod+KeyJ",
    });
    expect(bindings[ShortcutId.SAVE_NOTE]).toBe("Mod+Enter");
    expect(bindings[ShortcutId.BOLD]).toBe(SHORTCUTS[ShortcutId.BOLD].combo);
    expect(resolveBindings("nonsense")).toEqual(defaults);
  });

  it("lets save move to Ctrl+Enter", () => {
    expect(verdictOf(ShortcutId.SAVE_NOTE, "Mod+Enter", defaults)).toBeNull();
  });

  it("refuses a combo another action in the same place already owns", () => {
    expect(verdictOf(ShortcutId.SAVE_NOTE, "Mod+KeyB", defaults)).toEqual({
      reason: ShortcutRefusal.TAKEN,
      takenBy: ShortcutId.BOLD,
    });
  });

  it("allows the same combo where the two never run together", () => {
    expect(verdictOf(ShortcutId.OPEN_HOWTO, "Mod+KeyB", defaults)).toBeNull();
  });

  it("refuses combos without Mod or Alt and the ones the browser keeps", () => {
    expect(verdictOf(ShortcutId.SAVE_NOTE, "Shift+KeyS", defaults)?.reason).toBe(
      ShortcutRefusal.NO_MODIFIER,
    );
    expect(verdictOf(ShortcutId.OPEN_SEARCH, "Alt+KeyE", defaults)?.reason).toBe(
      ShortcutRefusal.NO_MODIFIER,
    );
    expect(verdictOf(ShortcutId.SAVE_NOTE, "Mod+KeyW", defaults)?.reason).toBe(
      ShortcutRefusal.RESERVED,
    );
    expect(verdictOf(ShortcutId.SAVE_NOTE, "Shift+Mod+KeyS", defaults)?.reason).toBe(
      ShortcutRefusal.MALFORMED,
    );
  });

  it("drops stored overrides that no longer fit instead of blocking every later change", () => {
    const stale = {
      retired: "Mod+KeyJ",
      [ShortcutId.SAVE_NOTE]: "Mod+KeyB",
      [ShortcutId.TOGGLE_EDIT]: "Mod+Enter",
    };
    expect(usableOverrides(stale)).toEqual({ [ShortcutId.TOGGLE_EDIT]: "Mod+Enter" });
    expect(resolveBindings(stale)[ShortcutId.SAVE_NOTE]).toBe(SHORTCUTS[ShortcutId.SAVE_NOTE].combo);
    expect(
      settingErrorOf("shortcuts", withBinding(usableOverrides(stale), ShortcutId.ITALIC, "Mod+Alt+KeyI")),
    ).toBeNull();
  });

  it("drops overrides that only clash once a rejected one falls back to its default", () => {
    const chained = {
      [ShortcutId.ITALIC]: "Mod+KeyB",
      [ShortcutId.UNDERLINE]: "Mod+KeyI",
      [ShortcutId.SAVE_NOTE]: "Mod+Enter",
    };
    expect(usableOverrides(chained)).toEqual({ [ShortcutId.SAVE_NOTE]: "Mod+Enter" });
    const bindings = resolveBindings(chained);
    expect(bindings[ShortcutId.ITALIC]).not.toBe(bindings[ShortcutId.UNDERLINE]);
    expect(
      settingErrorOf("shortcuts", withBinding(usableOverrides(chained), ShortcutId.BOLD, "Mod+Alt+KeyB")),
    ).toBeNull();
  });

  it("keeps a moved editor default quiet so the textarea or the editor can't grab it", () => {
    const moved = resolveBindings({ [ShortcutId.TASK_LIST]: "Mod+Alt+Shift+Digit3" });
    expect(isVacated(press("Digit9", "(", { ctrl: true, shift: true }), moved, false)).toBe(true);
    expect(isVacated(press("Digit9", "(", { ctrl: true, shift: true }), defaults, false)).toBe(false);
    const tableMoved = resolveBindings({ [ShortcutId.ADD_ROW_AFTER]: "Mod+Alt+Shift+F5" });
    expect(isVacated(press("KeyR", "r", { ctrl: true }), tableMoved, false)).toBe(false);
  });

  it("stores only what differs from the defaults", () => {
    expect(withBinding(undefined, ShortcutId.SAVE_NOTE, "Mod+Enter")).toEqual({
      [ShortcutId.SAVE_NOTE]: "Mod+Enter",
    });
    expect(withBinding({ [ShortcutId.SAVE_NOTE]: "Mod+Enter" }, ShortcutId.SAVE_NOTE, null)).toBeNull();
    expect(
      withBinding({}, ShortcutId.SAVE_NOTE, SHORTCUTS[ShortcutId.SAVE_NOTE].combo),
    ).toBeNull();
  });
});

describe("shortcuts setting check", () => {
  it("accepts a valid override and clearing back to defaults", () => {
    expect(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Mod+Enter" })).toBeNull();
    expect(settingErrorOf("shortcuts", null)).toBeNull();
  });

  it("refuses what the browser would never have sent", () => {
    expect(settingErrorOf("shortcuts", { madeUp: "Mod+KeyJ" })).not.toBeNull();
    expect(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Mod+KeyT" })).not.toBeNull();
    expect(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Mod+KeyB" })).not.toBeNull();
    expect(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: 5 })).not.toBeNull();
  });

  it("refuses with translation keys the settings page can show", () => {
    const refusals = Object.keys(en.shortcuts.refusals).map((key) => `shortcuts.refusals.${key}`);
    expect(refusals).toContain(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Mod+KeyT" }));
    expect(refusals).toContain(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Mod+KeyB" }));
    expect(refusals).toContain(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Shift+KeyS" }));
    expect(refusals).toContain(settingErrorOf("shortcuts", { [ShortcutId.SAVE_NOTE]: "Shift+Mod+KeyS" }));
  });
});
