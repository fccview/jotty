"use server";

import { dirname, join } from "path";
import fs from "fs/promises";
import { Result, CustomThemeConfig } from "@/app/_types";
import type { ThemeVariables } from "@/app/_types/theme";
import { getCurrentUser } from "../users";
import { logAudit } from "@/app/_server/actions/log";
import { validateThemeConfig } from "./validators";
import { writeJsonFile } from "../file";
import { withFileLock } from "../lib/file-lock";
import { broadcast } from "../ws/broadcast";
import { getSettings } from "./settings";
import { themeFor } from "./effective-theme";
import { BUILT_IN_THEMES } from "@/app/_consts/themes";
import {
  DEFAULT_THEME_ICON,
  MAX_THEME_NAME,
  THEMES_EVENT_ID,
  ThemeRefusal,
  type ThemeColors,
} from "@/app/_consts/theme-studio";
import { cleanColors } from "@/app/_utils/theme-colors";
import { themeIdFor } from "@/app/_utils/theme-ids";

type CustomThemes = CustomThemeConfig["custom-themes"];

export interface ThemeDraftInput {
  id?: string | null;
  name: string;
  icon?: string;
  colors: ThemeColors;
}

const THEMES_FILE = join("config", "themes.json");
const LEGACY_THEMES_FILE = join("_config", "themes.json");
const ICON_NAME = /^[A-Za-z0-9]{1,64}$/;
const EMPTY_CONFIG: CustomThemeConfig = { "custom-themes": {} };

type Outcome = { id: string } | { refusal: ThemeRefusal };

const own = (themes: CustomThemes, id: string) => Object.hasOwn(themes, id);

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

const readRaw = async (file: string): Promise<string | null> => {
  try {
    return await fs.readFile(join(process.cwd(), file), "utf-8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
};

const parseConfig = (content: string, file: string): CustomThemeConfig | null => {
  try {
    const config = JSON.parse(content);
    if (validateThemeConfig(config)) return config;
    console.warn(`Invalid ${file} format, using empty config`);
  } catch (error) {
    console.warn(`Could not parse ${file}, using empty config:`, error);
  }
  return null;
};

const readConfig = async (): Promise<CustomThemeConfig> => {
  for (const file of [THEMES_FILE, LEGACY_THEMES_FILE]) {
    const content = await readRaw(file);
    if (content !== null) return parseConfig(content, file) ?? EMPTY_CONFIG;
  }
  return EMPTY_CONFIG;
};

export const loadCustomThemes = async (): Promise<CustomThemeConfig> => {
  try {
    return await readConfig();
  } catch (error) {
    console.error("Could not read custom themes, using empty config:", error);
    return EMPTY_CONFIG;
  }
};

const adminUser = async () => {
  const user = await getCurrentUser();
  return user?.isAdmin ? user : null;
};

const seedThemesFile = async (themesPath: string) => {
  if ((await readRaw(THEMES_FILE)) !== null) return;
  const legacy = await readRaw(LEGACY_THEMES_FILE);
  const seed = JSON.stringify((legacy && parseConfig(legacy, LEGACY_THEMES_FILE)) || EMPTY_CONFIG, null, 2);
  await fs.mkdir(dirname(themesPath), { recursive: true });
  try {
    await fs.writeFile(themesPath, seed, { encoding: "utf-8", flag: "wx" });
  } catch (error) {
    if (codeOf(error) !== "EEXIST") throw error;
  }
};

const refuse = async (refusal: ThemeRefusal): Promise<Result<never>> => {
  await logAudit({
    level: "WARNING",
    action: "custom_theme_saved",
    category: "settings",
    success: false,
    errorMessage: refusal,
  });
  return { success: false, error: refusal };
};

const mutateThemes = async (change: (themes: CustomThemes) => Outcome): Promise<Outcome> => {
  const themesPath = join(process.cwd(), THEMES_FILE);
  await seedThemesFile(themesPath);
  return withFileLock(themesPath, async () => {
    const content = await readRaw(THEMES_FILE);
    const config = content === null ? null : parseConfig(content, THEMES_FILE);
    if (!config) return { refusal: ThemeRefusal.UNREADABLE };

    const outcome = change(config["custom-themes"]);
    if ("id" in outcome) await writeJsonFile(config, THEMES_FILE);
    return outcome;
  });
};

const takenIds = (themes: CustomThemes) =>
  new Set<string>([...BUILT_IN_THEMES.map((theme) => theme.id as string), ...Object.keys(themes)]);

const announce = (username: string) =>
  broadcast({ type: "settings", action: "updated", entityId: THEMES_EVENT_ID, username });

export const saveCustomTheme = async (draft: ThemeDraftInput): Promise<Result<{ id: string }>> => {
  const admin = await adminUser();
  if (!admin) return refuse(ThemeRefusal.UNAUTHORIZED);

  const name = draft.name?.trim().slice(0, MAX_THEME_NAME);
  if (!name) return refuse(ThemeRefusal.NAME_REQUIRED);

  const colors = cleanColors(draft.colors as Record<string, string>);
  if (!Object.keys(colors).length) return refuse(ThemeRefusal.INVALID);

  const icon = draft.icon && ICON_NAME.test(draft.icon) ? draft.icon : DEFAULT_THEME_ICON;

  try {
    const outcome = await mutateThemes((themes) => {
      if (draft.id && !own(themes, draft.id)) return { refusal: ThemeRefusal.NOT_FOUND };
      const id = draft.id || themeIdFor(name, takenIds(themes));
      themes[id] = { name, icon, colors };
      return { id };
    });

    if ("refusal" in outcome) return refuse(outcome.refusal);

    await logAudit({
      level: "INFO",
      action: "custom_theme_saved",
      category: "settings",
      success: true,
      metadata: { themeId: outcome.id, isNew: !draft.id },
    });
    await announce(admin.username);

    return { success: true, data: { id: outcome.id } };
  } catch (error) {
    console.error("Error saving custom theme:", error);
    return refuse(ThemeRefusal.SAVE_FAILED);
  }
};

export const deleteCustomTheme = async (id: string): Promise<Result<null>> => {
  const admin = await adminUser();
  if (!admin) return refuse(ThemeRefusal.UNAUTHORIZED);

  try {
    const outcome = await mutateThemes((themes) => {
      if (!own(themes, id)) return { refusal: ThemeRefusal.NOT_FOUND };
      delete themes[id];
      return { id };
    });

    if ("refusal" in outcome) return refuse(outcome.refusal);

    await logAudit({
      level: "INFO",
      action: "custom_theme_saved",
      category: "settings",
      success: true,
      metadata: { themeId: id, deleted: true },
    });
    await announce(admin.username);

    return { success: true, data: null };
  } catch (error) {
    console.error("Error deleting custom theme:", error);
    return refuse(ThemeRefusal.DELETE_FAILED);
  }
};

export const readThemePalette = async (
  id: string,
  prefersDark: boolean,
): Promise<Result<ThemeVariables>> => {
  if (!(await adminUser())) return { success: false, error: ThemeRefusal.UNAUTHORIZED };

  try {
    const [settings, config] = await Promise.all([getSettings(), loadCustomThemes()]);
    const theme = await themeFor({
      user: { preferredTheme: id },
      customThemes: config["custom-themes"],
      isRwMarkable: settings?.isRwMarkable,
      customCss: false,
    });
    const variables = prefersDark && theme.darkVariables ? theme.darkVariables : theme.variables;
    return { success: true, data: variables };
  } catch (error) {
    console.error("Error reading theme palette:", error);
    return { success: false, error: ThemeRefusal.PALETTE_FAILED };
  }
};
