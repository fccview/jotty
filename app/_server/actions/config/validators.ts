import { AppSettings, CustomThemeConfig, CustomEmojiConfig, SignInLimit } from "@/app/_types";
import {
  HEADER_NAME,
  MAX_SIGN_IN_ATTEMPTS,
  MAX_SIGN_IN_MINUTES,
  SIGN_IN_LIMIT_DEFAULTS,
} from "@/app/_consts/sign-in-limit";

export const validateThemeConfig = (config: any): config is CustomThemeConfig => {
  if (!config || typeof config !== "object") return false;
  if (!config["custom-themes"] || typeof config["custom-themes"] !== "object")
    return false;

  for (const [themeId, theme] of Object.entries(config["custom-themes"])) {
    if (typeof theme !== "object" || !theme) return false;
    const themeObj = theme as any;
    if (typeof themeObj.name !== "string") return false;
    if (themeObj.icon && typeof themeObj.icon !== "string") return false;
    if (!themeObj.colors || typeof themeObj.colors !== "object") return false;

    for (const [colorKey, colorValue] of Object.entries(themeObj.colors)) {
      if (typeof colorValue !== "string") return false;
    }
  }

  return true;
};

export const validateEmojiConfig = (config: any): config is CustomEmojiConfig => {
  if (!config || typeof config !== "object") return false;
  if (!config["custom-emojis"] || typeof config["custom-emojis"] !== "object")
    return false;

  for (const [key, value] of Object.entries(config["custom-emojis"])) {
    if (typeof value !== "string") return false;
  }

  return true;
};

type EditorSettings = AppSettings["editor"];

const EDITOR_FIELD_TYPES: Record<keyof EditorSettings, "boolean" | "string"> = {
  enableSlashCommands: "boolean",
  enableBubbleMenu: "boolean",
  enableTableToolbar: "boolean",
  enableBilateralLinks: "boolean",
  enableTags: "boolean",
  drawioUrl: "string",
  drawioProxyEnabled: "boolean",
  historyEnabled: "boolean",
};

export type EditorVerdict =
  | { patch: Partial<EditorSettings> }
  | { badField: string | null };

export const checkEditor = (raw: unknown): EditorVerdict => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { badField: null };
  }

  const incoming = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  for (const [field, kind] of Object.entries(EDITOR_FIELD_TYPES)) {
    if (!(field in incoming)) continue;
    if (typeof incoming[field] !== kind) return { badField: field };
    patch[field] = incoming[field];
  }

  return { patch: patch as Partial<EditorSettings> };
};

const _isCount = (value: unknown, max: number): boolean =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= max;

const SIGN_IN_LIMIT_CHECKS: Record<keyof SignInLimit, (value: unknown) => boolean> = {
  enabled: (value) => value === "yes" || value === "no",
  attempts: (value) => _isCount(value, MAX_SIGN_IN_ATTEMPTS),
  windowMinutes: (value) => _isCount(value, MAX_SIGN_IN_MINUTES),
  waitMinutes: (value) => _isCount(value, MAX_SIGN_IN_MINUTES),
  addressHeader: (value) => typeof value === "string" && HEADER_NAME.test(value),
};

const _soundFields = (raw: unknown): Partial<SignInLimit> => {
  if (!raw || typeof raw !== "object") return {};

  const incoming = raw as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(SIGN_IN_LIMIT_CHECKS)
      .filter(([field, isSound]) => isSound(incoming[field]))
      .map(([field]) => [field, incoming[field]]),
  );
};

export const signInLimitFrom = (raw: unknown): SignInLimit => ({
  ...SIGN_IN_LIMIT_DEFAULTS,
  ..._soundFields(raw),
});

export const isSignInLimit = (raw: unknown): raw is SignInLimit =>
  Object.keys(_soundFields(raw)).length === Object.keys(SIGN_IN_LIMIT_CHECKS).length;
