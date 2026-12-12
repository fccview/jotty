"use server";

import { join } from "path";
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
import { DEFAULT_THEME_ICON, MAX_THEME_NAME, THEMES_EVENT_ID, type ThemeColors } from "@/app/_consts/theme-studio";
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

enum ThemeRefusal {
  UNAUTHORIZED = "Unauthorized",
  NAME_REQUIRED = "Theme name is required",
  INVALID = "Invalid theme configuration",
  UNREADABLE = "themes.json is not valid, fix it before saving",
  NOT_FOUND = "Theme not found",
  SAVE_FAILED = "Failed to save custom theme",
  DELETE_FAILED = "Failed to delete custom theme",
}

const isRefusal = (outcome: string): outcome is ThemeRefusal =>
  Object.values<string>(ThemeRefusal).includes(outcome);

const own = (themes: CustomThemes, id: string) => Object.hasOwn(themes, id);

const readRaw = async (file: string): Promise<string | null> => {
  try {
    return await fs.readFile(join(process.cwd(), file), "utf-8");
  } catch {
    return null;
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

export const loadCustomThemes = async (): Promise<CustomThemeConfig> => {
  for (const file of [THEMES_FILE, LEGACY_THEMES_FILE]) {
    const content = await readRaw(file);
    if (content !== null) return parseConfig(content, file) ?? EMPTY_CONFIG;
  }
  return EMPTY_CONFIG;
};

const adminUser = async () => {
  const user = await getCurrentUser();
  return user?.isAdmin ? user : null;
};

const touchThemesFile = async (): Promise<string> => {
  const themesPath = join(process.cwd(), THEMES_FILE);
  if ((await readRaw(THEMES_FILE)) === null) {
    await writeJsonFile(await loadCustomThemes(), THEMES_FILE);
  }
  return themesPath;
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

const mutateThemes = async (
  change: (themes: CustomThemes) => string | ThemeRefusal,
): Promise<string | ThemeRefusal> => {
  const themesPath = await touchThemesFile();
  return withFileLock(themesPath, async () => {
    const content = await readRaw(THEMES_FILE);
    const config = content === null ? null : parseConfig(content, THEMES_FILE);
    if (!config) return ThemeRefusal.UNREADABLE;

    const outcome = change(config["custom-themes"]);
    if (isRefusal(outcome)) return outcome;

    await writeJsonFile(config, THEMES_FILE);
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
      if (draft.id && !own(themes, draft.id)) return ThemeRefusal.NOT_FOUND;
      const id = draft.id || themeIdFor(name, takenIds(themes));
      themes[id] = { name, icon, colors };
      return id;
    });

    if (isRefusal(outcome)) return refuse(outcome);

    await logAudit({
      level: "INFO",
      action: "custom_theme_saved",
      category: "settings",
      success: true,
      metadata: { themeId: outcome, isNew: !draft.id },
    });
    await announce(admin.username);

    return { success: true, data: { id: outcome } };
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
      if (!own(themes, id)) return ThemeRefusal.NOT_FOUND;
      delete themes[id];
      return id;
    });

    if (isRefusal(outcome)) return refuse(outcome);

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
    return { success: false, error: "Failed to read theme palette" };
  }
};
