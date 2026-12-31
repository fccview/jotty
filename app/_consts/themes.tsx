import {
  Sun03Icon,
  GibbousMoonIcon,
  SunsetIcon,
  CurvyRightDirectionIcon,
  Tree03Icon,
  MoonCloudIcon,
  PaintBrush04Icon,
  GithubIcon,
  Tv02Icon,
  Coffee02Icon,
  FlowerIcon,
  FireIcon,
  Leaf04Icon,
  Building02Icon,
  LaptopIcon,
  SourceCodeIcon,
  Tree07Icon,
  LaptopProgrammingIcon,
} from "hugeicons-react";
import {
  BORDER_RADIUS_VAR,
  NOTE_FONT_SIZE_VAR,
  NOTE_LINE_HEIGHT_VAR,
} from "@/app/_consts/styling";
import {
  QuickSettingId,
  SETTINGS_STORAGE_KEY,
  SETTINGS_STORE_VERSION,
  SYSTEM_THEME,
} from "@/app/_consts/quick-settings";

import { processCustomThemes } from "@/app/_utils/config-loader";
import { toTriplet } from "@/app/_utils/theme-colors";
import type { ComponentType } from "react";
import type { CustomThemeConfig } from "@/app/_types";
import type { DropdownOption } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";

type CustomThemes = CustomThemeConfig["custom-themes"];
import { LegacyLogo } from "@/app/_components/GlobalComponents/Layout/Logo/LegacyLogo";

const LegacyLogoBlue = (props: any) => (
  <LegacyLogo
    {...props}
    fillClass="fill-rwmarkable"
    strokeClass="stroke-rwmarkable"
  />
);

export const THEME_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  Sun03Icon,
  GibbousMoonIcon,
  SunsetIcon,
  CurvyRightDirectionIcon,
  Tree03Icon,
  MoonCloudIcon,
  PaintBrush04Icon,
  LaptopIcon,
  GithubIcon,
  Tv02Icon,
  Coffee02Icon,
  FlowerIcon,
  FireIcon,
  Leaf04Icon,
  Building02Icon,
  LaptopProgrammingIcon,
  SourceCodeIcon,
  LegacyLogo,
};

export const BUILT_IN_THEMES = [
  { id: "system" as const, name: "System", icon: LaptopIcon },
  { id: "light" as const, name: "Light", icon: Sun03Icon },
  { id: "dark" as const, name: "Dark", icon: GibbousMoonIcon },
  {
    id: "rwmarkable-light" as const,
    name: "RWMarkable Light",
    icon: LegacyLogoBlue,
  },
  {
    id: "rwmarkable-dark" as const,
    name: "RWMarkable Dark",
    icon: LegacyLogoBlue,
  },
  { id: "fccview" as const, name: "fccview", icon: SourceCodeIcon },
  { id: "sakura-blue" as const, name: "oxalorg/sakura-blue", icon: FlowerIcon },
  { id: "sakura-red" as const, name: "oxalorg/sakura-red", icon: FlowerIcon },
  { id: "black-white" as const, name: "Black & White", icon: PaintBrush04Icon },
  { id: "sunset" as const, name: "Sunset", icon: SunsetIcon },
  { id: "ocean" as const, name: "Ocean", icon: CurvyRightDirectionIcon },
  { id: "forest" as const, name: "Forest", icon: Tree03Icon },
  { id: "nord" as const, name: "Nord", icon: MoonCloudIcon },
  { id: "dracula" as const, name: "Dracula", icon: PaintBrush04Icon },
  { id: "monokai" as const, name: "Monokai", icon: LaptopProgrammingIcon },
  { id: "github-dark" as const, name: "GitHub Dark", icon: GithubIcon },
  { id: "tokyo-night" as const, name: "Tokyo Night", icon: Tv02Icon },
  { id: "catppuccin" as const, name: "Catppuccin", icon: Coffee02Icon },
  { id: "rose-pine" as const, name: "Rose Pine", icon: Tree07Icon },
  { id: "gruvbox" as const, name: "Gruvbox", icon: FireIcon },
  { id: "solarized-dark" as const, name: "Solarized Dark", icon: Leaf04Icon },
];

export const themeIconOf = (name?: string) =>
  (name && Object.hasOwn(THEME_ICONS, name) && THEME_ICONS[name]) || PaintBrush04Icon;

const FALLBACK_PREVIEW = { background: "249 249 249", primary: "157 95 254" };

export const themeOptionsOf = (customThemes: CustomThemes): DropdownOption[] => [
  ...BUILT_IN_THEMES.map(({ id, name, icon }) => ({
    id,
    name,
    icon,
    colors: THEME_PREVIEW_COLORS[id] || FALLBACK_PREVIEW,
  })),
  ...processCustomThemes({ "custom-themes": customThemes }).map(({ id, name, icon }) => {
    const colors = customThemes[id].colors;
    return {
      id,
      name,
      icon: themeIconOf(icon),
      colors: {
        background: toTriplet(colors["--background"]) || FALLBACK_PREVIEW.background,
        primary: toTriplet(colors["--primary"]) || FALLBACK_PREVIEW.primary,
      },
    };
  }),
];

export const isKnownTheme = (id: string, customThemes: CustomThemes) =>
  BUILT_IN_THEMES.some((theme) => theme.id === id) || Object.hasOwn(customThemes, id);

export const rgbToHex = (rgbString: string): string => {
  const [r, g, b] = rgbString.split(" ").map(Number);
  return `#${r.toString(16).padStart(2, "0")}${g
    .toString(16)
    .padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
};

const THEME_BACKGROUND_COLORS: Record<string, string> = {
  light: rgbToHex("255 255 255"),
  dark: rgbToHex("12 20 53"),
  "rwmarkable-light": rgbToHex("255 255 255"),
  "rwmarkable-dark": rgbToHex("17 24 39"),
  fccview: rgbToHex("12 20 53"),
  "black-white": rgbToHex("10 10 10"),
  sunset: rgbToHex("254 242 242"),
  ocean: rgbToHex("240 253 250"),
  forest: rgbToHex("248 250 252"),
  nord: rgbToHex("46 52 64"),
  dracula: rgbToHex("40 42 54"),
  monokai: rgbToHex("39 40 34"),
  "github-dark": rgbToHex("13 17 23"),
  "tokyo-night": rgbToHex("26 27 38"),
  catppuccin: rgbToHex("30 30 46"),
  "rose-pine": rgbToHex("25 23 36"),
  gruvbox: rgbToHex("40 40 40"),
  "solarized-dark": rgbToHex("0 43 54"),
  sakura: rgbToHex("249 249 249"),
  system: rgbToHex("255 255 255"),
};

export const THEME_PREVIEW_COLORS: Record<string, { background: string; primary: string }> = {
  system: { background: "249 249 249", primary: "157 95 254" },
  light: { background: "249 249 249", primary: "157 95 254" },
  dark: { background: "14 24 64", primary: "157 95 254" },
  "rwmarkable-light": { background: "249 249 249", primary: "37 99 235" },
  "rwmarkable-dark": { background: "17 24 39", primary: "59 130 246" },
  fccview: { background: "12 20 53", primary: "205 6 157" },
  "sakura-blue": { background: "249 249 249", primary: "29 116 132" },
  "sakura-red": { background: "249 249 249", primary: "152 44 97" },
  "black-white": { background: "10 10 10", primary: "90 90 90" },
  sunset: { background: "254 242 242", primary: "220 38 38" },
  ocean: { background: "239 246 255", primary: "37 99 235" },
  forest: { background: "240 253 244", primary: "22 163 74" },
  nord: { background: "236 239 244", primary: "94 129 172" },
  dracula: { background: "40 42 54", primary: "189 147 249" },
  monokai: { background: "39 40 34", primary: "253 151 31" },
  "github-dark": { background: "13 17 23", primary: "47 129 247" },
  "tokyo-night": { background: "26 27 38", primary: "125 207 255" },
  catppuccin: { background: "30 30 46", primary: "137 180 250" },
  "rose-pine": { background: "25 23 36", primary: "196 167 231" },
  gruvbox: { background: "40 40 40", primary: "250 189 47" },
  "solarized-dark": { background: "0 43 54", primary: "38 139 210" },
};

export const getThemeBackgroundColor = (themeId: string): string => {
  return THEME_BACKGROUND_COLORS[themeId] || THEME_BACKGROUND_COLORS["dark"];
};

export const OWNER_THEME_ATTR = "data-owner-theme";
export const CUSTOM_THEME_STYLE_ID = "custom-theme-styles";
export const CUSTOM_THEME_INIT_STYLE_ID = "custom-theme-init-styles";

export const inlineJson = (value: unknown) =>
  JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

export const themeInitScript = (customThemesData?: string) => `
(function() {
  try {
    const isRwMarkable = document.documentElement.getAttribute('data-rwmarkable') === 'true';
    const userPreferredTheme = document.documentElement.getAttribute('data-user-theme') || '';

    const settings = localStorage.getItem('${SETTINGS_STORAGE_KEY}');
    let localStorageTheme = '';

    if (settings) {
      const parsed = JSON.parse(settings);
      const isLegacy = !(parsed.version >= ${SETTINGS_STORE_VERSION});
      const local = (isLegacy ? parsed.state : parsed.state?.overrides) || {};

      if (typeof local['${QuickSettingId.THEME}'] === 'string') {
        localStorageTheme = local['${QuickSettingId.THEME}'];
      }
      if (isLegacy && localStorageTheme === '${SYSTEM_THEME}') {
        localStorageTheme = '';
      }

      const radius = local['${QuickSettingId.BORDER_RADIUS}'];
      if (typeof radius === 'number' && isFinite(radius)) {
        document.documentElement.style.setProperty('${BORDER_RADIUS_VAR}', radius + 'rem');
      }

      const noteFontSize = local['${QuickSettingId.NOTE_FONT_SIZE}'];
      if (typeof noteFontSize === 'number' && isFinite(noteFontSize)) {
        document.documentElement.style.setProperty('${NOTE_FONT_SIZE_VAR}', noteFontSize + 'px');
      }

      const noteLineHeight = local['${QuickSettingId.NOTE_LINE_HEIGHT}'];
      if (typeof noteLineHeight === 'number' && isFinite(noteLineHeight)) {
        document.documentElement.style.setProperty('${NOTE_LINE_HEIGHT_VAR}', String(noteLineHeight));
      }
    }

    if (document.documentElement.hasAttribute('${OWNER_THEME_ATTR}')) return;

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const chosenTheme = localStorageTheme || userPreferredTheme || '${SYSTEM_THEME}';
    let resolvedTheme;

    if (chosenTheme !== '${SYSTEM_THEME}') {
      resolvedTheme = chosenTheme;
    } else {
      if (isRwMarkable) {
        resolvedTheme = isDark ? 'rwmarkable-dark' : 'rwmarkable-light';
      } else {
        resolvedTheme = isDark ? 'dark' : 'light';
      }
    }

    const customThemes = ${customThemesData || "{}"};

    if (Object.prototype.hasOwnProperty.call(customThemes, resolvedTheme)) {
      const colors = customThemes[resolvedTheme].colors || {};
      const style = document.createElement('style');
      style.id = '${CUSTOM_THEME_INIT_STYLE_ID}';
      style.textContent = ':where(:root).' + resolvedTheme + '{' + Object.entries(colors).map(function(entry) {
        return entry[0] + ':' + entry[1] + ';';
      }).join('') + '}';
      document.head.appendChild(style);
    }

    document.documentElement.classList.add(resolvedTheme);
  } catch (e) {
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isRwMarkable = document.documentElement.getAttribute('data-rwmarkable') === 'true';
    const fallbackTheme = isRwMarkable ?
      (isDark ? 'rwmarkable-dark' : 'rwmarkable-light') :
      (isDark ? 'dark' : 'light');
    document.documentElement.classList.add(fallbackTheme);
  }
})();
`;
