import {
  COMBO_SEPARATOR,
  KEY_CODE_PATTERN,
  RESERVED_COMBOS,
  SCOPE_OVERLAPS,
  SHORTCUTS,
} from "@/app/_consts/shortcuts";
import {
  ComboVerdict,
  KeyPress,
  ParsedCombo,
  ShortcutBindings,
  ShortcutId,
  ShortcutModifier,
  ShortcutOverrides,
  ShortcutRefusal,
  ShortcutScope,
} from "@/app/_types/shortcuts";

const SHORTCUT_IDS = Object.values(ShortcutId);
const MODIFIERS = Object.values(ShortcutModifier);
const LETTER = /^[a-z]$/i;
const LETTER_OR_DIGIT = /^[a-z0-9]$/i;
const LETTER_PREFIX = "Key";
const ALT_GRAPH = "AltGraph" as const;
const DEAD_KEY = "Dead";

const KEY_GLYPHS: Record<string, string> = {
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
};

const MAC_GLYPHS: Record<ShortcutModifier, string> = {
  [ShortcutModifier.MOD]: "⌘",
  [ShortcutModifier.ALT]: "⌥",
  [ShortcutModifier.SHIFT]: "⇧",
};

const MAC_KEY_NAMES: Record<ShortcutModifier, string> = {
  [ShortcutModifier.MOD]: "⌘ Cmd",
  [ShortcutModifier.ALT]: "⌥ Option",
  [ShortcutModifier.SHIFT]: "Shift",
};

const PC_NAMES: Record<ShortcutModifier, string> = {
  [ShortcutModifier.MOD]: "Ctrl",
  [ShortcutModifier.ALT]: "Alt",
  [ShortcutModifier.SHIFT]: "Shift",
};

export const isMacPlatform = () =>
  typeof navigator !== "undefined" && /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform);

const parsedCombos = new Map<string, ParsedCombo | null>();

export const parseCombo = (combo: unknown): ParsedCombo | null => {
  if (typeof combo !== "string") return null;
  if (!parsedCombos.has(combo)) parsedCombos.set(combo, _parse(combo));
  return parsedCombos.get(combo) ?? null;
};

const _parse = (combo: string): ParsedCombo | null => {
  const parts = combo.split(COMBO_SEPARATOR);
  const code = parts.pop() || "";
  if (!KEY_CODE_PATTERN.test(code)) return null;
  if (parts.some((part) => !MODIFIERS.includes(part as ShortcutModifier))) return null;
  if (new Set(parts).size !== parts.length) return null;

  return {
    code,
    mod: parts.includes(ShortcutModifier.MOD),
    alt: parts.includes(ShortcutModifier.ALT),
    shift: parts.includes(ShortcutModifier.SHIFT),
  };
};

export const comboOf = ({ code, mod, alt, shift }: ParsedCombo) =>
  [
    mod && ShortcutModifier.MOD,
    alt && ShortcutModifier.ALT,
    shift && ShortcutModifier.SHIFT,
    code,
  ]
    .filter(Boolean)
    .join(COMBO_SEPARATOR);

export const canonicalCombo = (combo: unknown) => {
  const parsed = parseCombo(combo);
  return parsed ? comboOf(parsed) : null;
};

export const keyCodeOf = ({ key, code }: KeyPress) =>
  LETTER.test(key) ? `${LETTER_PREFIX}${key.toUpperCase()}` : code;

const isAltGraphTyping = (event: KeyPress, isMac: boolean) =>
  !isMac &&
  event.getModifierState?.(ALT_GRAPH) === true &&
  (event.key === DEAD_KEY || (event.key.length === 1 && !LETTER_OR_DIGIT.test(event.key)));

const hasForeignModifier = (event: KeyPress, isMac: boolean) =>
  isMac ? event.ctrlKey : event.metaKey;

const isUnbindable = (event: KeyPress, isMac: boolean) =>
  hasForeignModifier(event, isMac) || isAltGraphTyping(event, isMac);

export const comboFromEvent = (event: KeyPress, isMac: boolean): string | null => {
  const code = keyCodeOf(event);
  if (!KEY_CODE_PATTERN.test(code) || isUnbindable(event, isMac)) return null;
  return comboOf({
    code,
    mod: isMac ? event.metaKey : event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
  });
};

export const matchesCombo = (event: KeyPress, combo: ParsedCombo, isMac: boolean) =>
  !isUnbindable(event, isMac) &&
  combo.code === keyCodeOf(event) &&
  combo.mod === (isMac ? event.metaKey : event.ctrlKey) &&
  combo.alt === event.altKey &&
  combo.shift === event.shiftKey;

const QUIETED_SCOPES = [ShortcutScope.EDITOR, ShortcutScope.NOTE];

export const isVacated = (event: KeyPress, bindings: ShortcutBindings, isMac: boolean) =>
  SHORTCUT_IDS.some((id) => {
    const original = parseCombo(SHORTCUTS[id].combo);
    return (
      QUIETED_SCOPES.includes(SHORTCUTS[id].scope) &&
      bindings[id] !== SHORTCUTS[id].combo &&
      original !== null &&
      matchesCombo(event, original, isMac)
    );
  });

export const modifierName = (modifier: ShortcutModifier, isMac: boolean) =>
  (isMac ? MAC_GLYPHS : PC_NAMES)[modifier];

const keyNameOf = (code: string) =>
  KEY_GLYPHS[code] ?? code.replace(/^(Key|Digit|Numpad)/, "");

export const comboParts = (combo: string, isMac: boolean): string[] => {
  const parsed = parseCombo(combo);
  if (!parsed) return [];
  const names = isMac ? MAC_GLYPHS : PC_NAMES;
  const mod = parsed.mod && names[ShortcutModifier.MOD];
  const alt = parsed.alt && names[ShortcutModifier.ALT];
  const shift = parsed.shift && names[ShortcutModifier.SHIFT];
  const modifiers = isMac ? [alt, shift, mod] : [mod, alt, shift];
  return [...modifiers.filter((part): part is string => Boolean(part)), keyNameOf(parsed.code)];
};

export const comboKeys = (combo: string, isMac: boolean): string[] => {
  const parsed = parseCombo(combo);
  if (!parsed) return [];
  const names = isMac ? MAC_KEY_NAMES : PC_NAMES;
  const modifiers = [
    parsed.mod && names[ShortcutModifier.MOD],
    parsed.shift && names[ShortcutModifier.SHIFT],
    parsed.alt && names[ShortcutModifier.ALT],
  ];
  return [...modifiers.filter((part): part is string => Boolean(part)), keyNameOf(parsed.code)];
};

export const comboLabel = (combo: string, isMac: boolean) =>
  comboParts(combo, isMac).join(isMac ? "" : COMBO_SEPARATOR);

export const isReservedCombo = (combo: string) => RESERVED_COMBOS.includes(combo);

export const bindingsOf = (overrides?: unknown): ShortcutBindings => {
  const stored =
    overrides && typeof overrides === "object" ? (overrides as Record<string, unknown>) : {};

  return Object.fromEntries(
    SHORTCUT_IDS.map((id) => [id, canonicalCombo(stored[id]) ?? SHORTCUTS[id].combo]),
  ) as ShortcutBindings;
};

export const clashOf = (
  id: ShortcutId,
  combo: string,
  bindings: ShortcutBindings,
): ShortcutId | undefined => {
  const overlaps = SCOPE_OVERLAPS[SHORTCUTS[id].scope];
  return SHORTCUT_IDS.find(
    (other) =>
      other !== id &&
      bindings[other] === combo &&
      overlaps.includes(SHORTCUTS[other].scope),
  );
};

export const verdictOf = (
  id: ShortcutId,
  combo: string,
  bindings: ShortcutBindings,
): ComboVerdict | null => {
  const parsed = parseCombo(combo);
  if (!parsed || comboOf(parsed) !== combo) return { reason: ShortcutRefusal.MALFORMED };
  if (!parsed.mod) return { reason: ShortcutRefusal.NO_MODIFIER };
  if (isReservedCombo(combo)) return { reason: ShortcutRefusal.RESERVED };

  const takenBy = clashOf(id, combo, bindings);
  return takenBy ? { reason: ShortcutRefusal.TAKEN, takenBy } : null;
};

const keepUsable = (overrides: ShortcutOverrides): ShortcutOverrides => {
  const bindings = bindingsOf(overrides);
  const kept: ShortcutOverrides = Object.fromEntries(
    (Object.keys(overrides) as ShortcutId[])
      .filter((id) => verdictOf(id, bindings[id], bindings) === null)
      .map((id) => [id, bindings[id]]),
  );
  return Object.keys(kept).length === Object.keys(overrides).length ? kept : keepUsable(kept);
};

export const usableOverrides = (overrides?: unknown): ShortcutOverrides => {
  const bindings = bindingsOf(overrides);
  const stored =
    overrides && typeof overrides === "object" ? (overrides as Record<string, unknown>) : {};

  return keepUsable(
    Object.fromEntries(SHORTCUT_IDS.filter((id) => id in stored).map((id) => [id, bindings[id]])),
  );
};

export const resolveBindings = (overrides?: unknown) =>
  bindingsOf(usableOverrides(overrides));

export const withBinding = (
  overrides: ShortcutOverrides | undefined,
  id: ShortcutId,
  combo: string | null,
): ShortcutOverrides | null => {
  const next: ShortcutOverrides = { ...overrides };
  delete next[id];
  if (combo && combo !== SHORTCUTS[id].combo) next[id] = combo;
  return Object.keys(next).length > 0 ? next : null;
};
