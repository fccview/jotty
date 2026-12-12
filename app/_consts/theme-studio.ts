export enum ThemeVar {
  BACKGROUND = "--background",
  BACKGROUND_SECONDARY = "--background-secondary",
  FOREGROUND = "--foreground",
  CARD = "--card",
  CARD_FOREGROUND = "--card-foreground",
  POPOVER = "--popover",
  POPOVER_FOREGROUND = "--popover-foreground",
  PRIMARY = "--primary",
  PRIMARY_FOREGROUND = "--primary-foreground",
  SECONDARY = "--secondary",
  SECONDARY_FOREGROUND = "--secondary-foreground",
  MUTED = "--muted",
  MUTED_FOREGROUND = "--muted-foreground",
  ACCENT = "--accent",
  ACCENT_FOREGROUND = "--accent-foreground",
  DESTRUCTIVE = "--destructive",
  DESTRUCTIVE_FOREGROUND = "--destructive-foreground",
  WARNING = "--warning",
  BORDER = "--border",
  INPUT = "--input",
  RING = "--ring",
}

export enum TokenGroup {
  SURFACES = "surfaces",
  TEXT = "text",
  BRAND = "brand",
  LINES = "lines",
  ALERTS = "alerts",
}

export type ThemeColors = Partial<Record<ThemeVar, string>>;

export interface ThemeToken {
  name: ThemeVar;
  group: TokenGroup;
  on?: ThemeVar;
  minContrast?: number;
}

export const TEXT_CONTRAST = 4.5;
export const UI_CONTRAST = 3;

export const THEME_TOKENS: ThemeToken[] = [
  { name: ThemeVar.BACKGROUND, group: TokenGroup.SURFACES },
  { name: ThemeVar.CARD, group: TokenGroup.SURFACES },
  { name: ThemeVar.POPOVER, group: TokenGroup.SURFACES },
  { name: ThemeVar.SECONDARY, group: TokenGroup.SURFACES },
  { name: ThemeVar.MUTED, group: TokenGroup.SURFACES },
  { name: ThemeVar.ACCENT, group: TokenGroup.SURFACES },
  { name: ThemeVar.BACKGROUND_SECONDARY, group: TokenGroup.SURFACES },
  { name: ThemeVar.FOREGROUND, group: TokenGroup.TEXT, on: ThemeVar.BACKGROUND },
  { name: ThemeVar.CARD_FOREGROUND, group: TokenGroup.TEXT, on: ThemeVar.CARD },
  { name: ThemeVar.POPOVER_FOREGROUND, group: TokenGroup.TEXT, on: ThemeVar.POPOVER },
  { name: ThemeVar.SECONDARY_FOREGROUND, group: TokenGroup.TEXT, on: ThemeVar.SECONDARY },
  { name: ThemeVar.MUTED_FOREGROUND, group: TokenGroup.TEXT, on: ThemeVar.MUTED },
  { name: ThemeVar.ACCENT_FOREGROUND, group: TokenGroup.TEXT, on: ThemeVar.ACCENT },
  { name: ThemeVar.PRIMARY, group: TokenGroup.BRAND, on: ThemeVar.BACKGROUND, minContrast: UI_CONTRAST },
  { name: ThemeVar.PRIMARY_FOREGROUND, group: TokenGroup.BRAND, on: ThemeVar.PRIMARY },
  { name: ThemeVar.RING, group: TokenGroup.BRAND },
  { name: ThemeVar.BORDER, group: TokenGroup.LINES },
  { name: ThemeVar.INPUT, group: TokenGroup.LINES },
  { name: ThemeVar.DESTRUCTIVE, group: TokenGroup.ALERTS, on: ThemeVar.BACKGROUND, minContrast: UI_CONTRAST },
  { name: ThemeVar.DESTRUCTIVE_FOREGROUND, group: TokenGroup.ALERTS, on: ThemeVar.DESTRUCTIVE },
  { name: ThemeVar.WARNING, group: TokenGroup.ALERTS, on: ThemeVar.BACKGROUND, minContrast: UI_CONTRAST },
];

export const TOKEN_GROUPS: TokenGroup[] = [
  TokenGroup.SURFACES,
  TokenGroup.TEXT,
  TokenGroup.BRAND,
  TokenGroup.LINES,
  TokenGroup.ALERTS,
];

export const SEED_VARS = [ThemeVar.BACKGROUND, ThemeVar.FOREGROUND, ThemeVar.PRIMARY] as const;

export type SeedVar = (typeof SEED_VARS)[number];

export const THEME_VARS = new Set<string>(Object.values(ThemeVar));

export const DEFAULT_THEME_ICON = "PaintBrush04Icon";

export const MAX_THEME_NAME = 60;

export const SPOTLIGHT_COLOR = "255 0 170";
export const SPOTLIGHT_BLINK_MS = 420;

export const STUDIO_ATTR = "data-theme-studio";

export enum StudioDock {
  DOCKED = "docked",
  FLOATING = "floating",
}

export const THEMES_EVENT_ID = "custom-themes";

export enum ThemeRefusal {
  UNAUTHORIZED = "unauthorized",
  NAME_REQUIRED = "nameRequired",
  INVALID = "invalid",
  UNREADABLE = "unreadable",
  NOT_FOUND = "notFound",
  SAVE_FAILED = "saveFailed",
  DELETE_FAILED = "deleteFailed",
  PALETTE_FAILED = "paletteFailed",
}

export const isThemeRefusal = (code: unknown): code is ThemeRefusal =>
  Object.values<unknown>(ThemeRefusal).includes(code);
