import {
  TEXT_CONTRAST,
  THEME_VARS,
  ThemeVar,
  type ThemeColors,
} from "@/app/_consts/theme-studio";

type Channels = [number, number, number];

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const NUMBERS = /^(?:rgba?\()?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*(?:[/,][^)]*)?\)?$/i;
const BLACK = "0 0 0";
const WHITE = "255 255 255";
const NUDGE_STEPS = 20;

const clampByte = (value: number) => Math.min(255, Math.max(0, Math.round(value)));

const tripletOf = ([r, g, b]: Channels) => `${clampByte(r)} ${clampByte(g)} ${clampByte(b)}`;

const fromHex = (hex: string): Channels => {
  const digits = hex.length === 3 ? hex.replace(/./g, (char) => char + char) : hex;
  return [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16)) as Channels;
};

export const toTriplet = (value?: string | null): string | null => {
  const raw = value?.trim();
  if (!raw) return null;

  const hex = raw.match(HEX);
  if (hex) return tripletOf(fromHex(hex[1]));

  const numbers = raw.match(NUMBERS);
  if (!numbers) return null;
  const channels = numbers.slice(1, 4).map(Number);
  return channels.every((channel) => channel <= 255) ? tripletOf(channels as Channels) : null;
};

const channelsOf = (triplet: string): Channels =>
  triplet.split(" ").map(Number) as Channels;

export const tripletToHex = (triplet: string): string =>
  `#${channelsOf(triplet)
    .map((channel) => clampByte(channel).toString(16).padStart(2, "0"))
    .join("")}`;

const linear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

export const luminance = (triplet: string): number => {
  const [r, g, b] = channelsOf(triplet).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrastRatio = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

export const isDark = (triplet: string): boolean => luminance(triplet) < 0.18;

export const mix = (from: string, to: string, weight: number): string => {
  const a = channelsOf(from);
  const b = channelsOf(to);
  return tripletOf(a.map((channel, index) => channel + (b[index] - channel) * weight) as Channels);
};

export const readableOn = (background: string, preferred?: string, minimum = TEXT_CONTRAST): string => {
  if (preferred && contrastRatio(preferred, background) >= minimum) return preferred;

  const extreme = contrastRatio(WHITE, background) >= contrastRatio(BLACK, background) ? WHITE : BLACK;
  if (!preferred) return extreme;

  for (let step = 1; step <= NUDGE_STEPS; step++) {
    const nudged = mix(preferred, extreme, step / NUDGE_STEPS);
    if (contrastRatio(nudged, background) >= minimum) return nudged;
  }

  return extreme;
};

export interface PaletteSeeds {
  background: string;
  foreground: string;
  primary: string;
}

export const generatePalette = ({ background, foreground, primary }: PaletteSeeds): Required<ThemeColors> => {
  const dark = isDark(background);
  const text = readableOn(background, foreground);
  const surface = mix(background, text, dark ? 0.08 : 0.05);
  const surfaceText = readableOn(surface, text);
  const destructive = readableOn(background, dark ? "248 113 113" : "220 38 38", 3);
  const warning = readableOn(background, dark ? "251 191 36" : "217 119 6", 3);
  const line = mix(background, text, dark ? 0.16 : 0.12);

  return {
    [ThemeVar.BACKGROUND]: background,
    [ThemeVar.BACKGROUND_SECONDARY]: surface,
    [ThemeVar.FOREGROUND]: text,
    [ThemeVar.CARD]: background,
    [ThemeVar.CARD_FOREGROUND]: text,
    [ThemeVar.POPOVER]: background,
    [ThemeVar.POPOVER_FOREGROUND]: text,
    [ThemeVar.PRIMARY]: primary,
    [ThemeVar.PRIMARY_FOREGROUND]: readableOn(primary, background),
    [ThemeVar.SECONDARY]: surface,
    [ThemeVar.SECONDARY_FOREGROUND]: surfaceText,
    [ThemeVar.MUTED]: surface,
    [ThemeVar.MUTED_FOREGROUND]: readableOn(surface, mix(surfaceText, background, 0.4)),
    [ThemeVar.ACCENT]: surface,
    [ThemeVar.ACCENT_FOREGROUND]: surfaceText,
    [ThemeVar.DESTRUCTIVE]: destructive,
    [ThemeVar.DESTRUCTIVE_FOREGROUND]: readableOn(destructive, background),
    [ThemeVar.WARNING]: warning,
    [ThemeVar.BORDER]: line,
    [ThemeVar.INPUT]: line,
    [ThemeVar.RING]: primary,
  };
};

export const cleanColors = (colors: Record<string, string> | undefined | null): ThemeColors => {
  const cleaned: ThemeColors = {};
  Object.entries(colors ?? {}).forEach(([name, value]) => {
    const triplet = THEME_VARS.has(name) ? toTriplet(value) : null;
    if (triplet) cleaned[name as ThemeVar] = triplet;
  });
  return cleaned;
};

export const sameColors = (a: ThemeColors, b: ThemeColors): boolean => {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<ThemeVar>;
  return Array.from(names).every((name) => a[name] === b[name]);
};

const FALLBACK_SEEDS: PaletteSeeds = { background: "249 249 249", foreground: "48 48 48", primary: "157 95 254" };

export const completePalette = (colors: ThemeColors): Required<ThemeColors> => ({
  ...generatePalette({
    background: colors[ThemeVar.BACKGROUND] ?? FALLBACK_SEEDS.background,
    foreground: colors[ThemeVar.FOREGROUND] ?? FALLBACK_SEEDS.foreground,
    primary: colors[ThemeVar.PRIMARY] ?? FALLBACK_SEEDS.primary,
  }),
  ...colors,
});
