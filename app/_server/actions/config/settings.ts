"use server";

import path from "path";
import fs from "fs/promises";
import { Result, AppSettings, SignInSight } from "@/app/_types";
import { getCurrentUser, isAdmin } from "../users";
import { revalidatePath, revalidateTag } from "next/cache";
import { MAX_FILE_SIZE } from "@/app/_consts/files";
import { logAudit } from "@/app/_server/actions/log";
import { DEFAULT_BORDER_RADIUS, clampRadius } from "@/app/_consts/styling";
import { runQueued } from "@/app/_server/actions/lib/concurrency";
import { getTranslations } from "next-intl/server";
import { isSignInLimit, signInLimitFrom } from "@/app/_utils/sign-in-limit-utils";
import { checkEditor } from "./validators";
import { findDoor } from "../auth/doorstep";
import { MAX_SIGN_IN_ATTEMPTS, MAX_SIGN_IN_MINUTES } from "@/app/_consts/sign-in-limit";
import { broadcast } from "@/app/_server/actions/ws/broadcast";

const DATA_SETTINGS_PATH = path.join(process.cwd(), "data", "settings.json");
const SETTINGS_LANE = "app-settings";
const CONFIG_SETTINGS_PATH = path.join(
  process.cwd(),
  "config",
  "settings.json",
);

const _persist = async (
  patch: Partial<AppSettings>,
): Promise<AppSettings> =>
  runQueued(SETTINGS_LANE, async () => {
    const existing = await _allSettings();
    const merged: AppSettings = { ...existing, ...patch };

    const dataDir = path.dirname(DATA_SETTINGS_PATH);
    try {
      await fs.access(dataDir);
    } catch {
      await fs.mkdir(dataDir, { recursive: true });
    }

    await fs.writeFile(DATA_SETTINGS_PATH, JSON.stringify(merged, null, 2));
    return merged;
  });

const _allSettings = async () => {
  const defaultSettings = {
    appName: "jotty·page",
    appDescription:
      "A simple, fast, and lightweight checklist and notes application",
    "16x16Icon": "",
    "32x32Icon": "",
    "180x180Icon": "",
    "512x512Icon": "",
    "192x192Icon": "",
    notifyNewUpdates: "yes",
    maximumFileSize: MAX_FILE_SIZE,
    parseContent: "yes",
    adminContentAccess: "yes",
    defaultDateFormat: "dd/mm/yyyy",
    defaultTimeFormat: "12-hours",
    borderRadius: DEFAULT_BORDER_RADIUS,
    editor: {
      enableSlashCommands: true,
      enableBubbleMenu: true,
      enableTableToolbar: true,
      enableBilateralLinks: true,
      drawioProxyEnabled: false,
      historyEnabled: false,
    },
  };

  try {
    const dataSettingsPath = path.join(process.cwd(), "data", "settings.json");
    let settings;
    try {
      const content = await fs.readFile(dataSettingsPath, "utf-8");
      settings = JSON.parse(content);
    } catch {
      const configSettingsPath = path.join(
        process.cwd(),
        "config",
        "settings.json",
      );
      const content = await fs.readFile(configSettingsPath, "utf-8");
      settings = JSON.parse(content);
    }

    settings.borderRadius = clampRadius(settings.borderRadius);

    if (!settings.editor) {
      settings.editor = defaultSettings.editor;
    } else {
      settings.editor = {
        ...defaultSettings.editor,
        ...settings.editor,
      };
    }

    return settings;
  } catch (error) {
    return defaultSettings;
  }
};

export const getSettings = async () => {
  const settings = await _allSettings();
  delete settings.signInLimit;
  return settings;
};

export const getSignInSight = async (): Promise<Result<SignInSight>> => {
  if (!(await isAdmin())) return { success: false, error: "Unauthorized" };

  const { address, isUnguarded } = await findDoor();
  return { success: true, data: { address, isUnguarded } };
};

export const getAppSettings = async (): Promise<Result<AppSettings>> => {
  try {
    const admin = await isAdmin();
    if (!admin) {
      return { success: false, error: "Unauthorized" };
    }

    let settings: AppSettings;
    try {
      const settingsContent = await fs.readFile(DATA_SETTINGS_PATH, "utf-8");
      settings = JSON.parse(settingsContent);
    } catch {
      try {
        const settingsContent = await fs.readFile(
          CONFIG_SETTINGS_PATH,
          "utf-8",
        );
        settings = JSON.parse(settingsContent);
      } catch {
        settings = {
          appName: "",
          appDescription: "",
          "16x16Icon": "",
          "32x32Icon": "",
          "180x180Icon": "",
          "512x512Icon": "",
          "192x192Icon": "",
          notifyNewUpdates: "yes",
          parseContent: "yes",
          maximumFileSize: MAX_FILE_SIZE,
          adminContentAccess: "yes",
          hideLanguageSelector: "no",
          defaultDateFormat: "dd/mm/yyyy",
          defaultTimeFormat: "12-hours",
          editor: {
            enableSlashCommands: true,
            enableBubbleMenu: true,
            enableTableToolbar: true,
            enableBilateralLinks: true,
            drawioProxyEnabled: false,
          },
        };
      }
    }

    if (!settings.adminContentAccess) {
      settings.adminContentAccess = "yes";
    }

    if (!settings.defaultDateFormat) {
      settings.defaultDateFormat = "dd/mm/yyyy";
    }

    if (!settings.defaultTimeFormat) {
      settings.defaultTimeFormat = "12-hours";
    }

    if (!settings.editor) {
      settings.editor = {
        enableSlashCommands: true,
        enableBubbleMenu: true,
        enableTableToolbar: true,
        enableBilateralLinks: true,
        drawioProxyEnabled: false,
      };
    }

    settings.signInLimit = signInLimitFrom(settings.signInLimit);

    return { success: true, data: settings };
  } catch (error) {
    console.error("Error reading app settings:", error);
    return { success: false, error: "Failed to read settings" };
  }
};

const _unpacked = (formData: FormData, field: string): unknown => {
  const packed = formData.get(field);
  if (typeof packed !== "string" || !packed) return undefined;

  try {
    return JSON.parse(packed);
  } catch (error) {
    console.warn(`Unparseable ${field} settings, keeping current ones:`, error);
    return undefined;
  }
};

export const updateAppSettings = async (
  formData: FormData,
): Promise<Result<null>> => {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser?.isAdmin) {
      await logAudit({
        level: "WARNING",
        action: "app_settings_updated",
        category: "settings",
        success: false,
        errorMessage: "Unauthorized: Admin access required",
      });
      return { success: false, error: "Unauthorized: Admin access required" };
    }

    if (!currentUser?.isSuperAdmin) {
      await logAudit({
        level: "WARNING",
        action: "app_settings_updated",
        category: "settings",
        success: false,
        errorMessage: "Unauthorized: Super admin access required",
      });
      return {
        success: false,
        error: "Unauthorized: Only the system owner can modify app settings",
      };
    }

    const appName = (formData.get("appName") as string) || "";
    const appDescription = (formData.get("appDescription") as string) || "";
    const icon16x16 = (formData.get("16x16Icon") as string) || "";
    const icon32x32 = (formData.get("32x32Icon") as string) || "";
    const icon180x180 = (formData.get("180x180Icon") as string) || "";
    const icon512x512 = (formData.get("512x512Icon") as string) || "";
    const icon192x192 = (formData.get("192x192Icon") as string) || "";
    const notifyNewUpdates =
      (formData.get("notifyNewUpdates") as "yes" | "no") || "yes";
    const parseContent =
      (formData.get("parseContent") as "yes" | "no") || "yes";
    const maximumFileSize =
      Number(formData.get("maximumFileSize")) || MAX_FILE_SIZE;
    const adminContentAccess =
      (formData.get("adminContentAccess") as "yes" | "no") || "yes";
    const maxLogAgeDays = Number(formData.get("maxLogAgeDays")) || 0;
    const hideLanguageSelector =
      (formData.get("hideLanguageSelector") as "yes" | "no") || "no";
    const defaultDateFormat =
      (formData.get("defaultDateFormat") as
        | "dd/mm/yyyy"
        | "mm/dd/yyyy"
        | "yyyy/mm/dd") || "dd/mm/yyyy";
    const defaultTimeFormat =
      (formData.get("defaultTimeFormat") as "12-hours" | "24-hours") ||
      "12-hours";

    const existing = await getSettings();
    const cascadeInput = formData.get("cascadeParents");
    const cascadeParents =
      cascadeInput === "no" || cascadeInput === "yes"
        ? cascadeInput
        : existing.cascadeParents === "no" ? "no" : "yes";
    let editorSettings: AppSettings["editor"] = existing.editor;

    const editorInput = _unpacked(formData, "editor");
    const signInLimit = _unpacked(formData, "signInLimit");

    if (signInLimit !== undefined && !isSignInLimit(signInLimit)) {
      const t = await getTranslations("errors");
      await logAudit({
        level: "WARNING",
        action: "app_settings_updated",
        category: "settings",
        success: false,
        errorMessage: "Invalid sign in limit",
      });
      return {
        success: false,
        error: t("invalidSignInLimit", { attempts: MAX_SIGN_IN_ATTEMPTS, minutes: MAX_SIGN_IN_MINUTES }),
      };
    }

    if (editorInput !== undefined) {
      const verdict = checkEditor(editorInput);

      if ("badField" in verdict) {
        const t = await getTranslations("errors");
        const error = verdict.badField
          ? t("invalidEditorSetting", { field: verdict.badField })
          : t("invalidEditorSettings");

        await logAudit({
          level: "WARNING",
          action: "app_settings_updated",
          category: "settings",
          success: false,
          errorMessage: `Invalid editor settings: ${verdict.badField || "not an object"}`,
        });
        return { success: false, error };
      }

      editorSettings = { ...existing.editor, ...verdict.patch };
    }

    await _persist({
      appName,
      appDescription,
      "16x16Icon": icon16x16,
      "32x32Icon": icon32x32,
      "180x180Icon": icon180x180,
      "512x512Icon": icon512x512,
      "192x192Icon": icon192x192,
      notifyNewUpdates: notifyNewUpdates,
      parseContent: parseContent,
      maximumFileSize: maximumFileSize,
      adminContentAccess: adminContentAccess,
      maxLogAgeDays: maxLogAgeDays,
      hideLanguageSelector: hideLanguageSelector,
      cascadeParents: cascadeParents,
      defaultDateFormat: defaultDateFormat,
      defaultTimeFormat: defaultTimeFormat,
      editor: editorSettings,
      ...(signInLimit && { signInLimit }),
    });

    await logAudit({
      level: "INFO",
      action: "app_settings_updated",
      category: "settings",
      success: true,
      metadata: {
        appName,
        notifyNewUpdates,
        parseContent,
        maximumFileSize,
        editorSettings,
        signInLimit,
      },
    });

    revalidatePath("/admin");
    revalidatePath("/");
    revalidateTag("layout-notes", { expire: 0 });
    revalidateTag("layout-checklists", { expire: 0 });

    await broadcast({ type: "settings", action: "updated", username: currentUser.username });

    return { success: true, data: null };
  } catch (error) {
    console.error("Error saving app settings:", error);
    await logAudit({
      level: "ERROR",
      action: "app_settings_updated",
      category: "settings",
      success: false,
      errorMessage: "Failed to save settings",
    });
    return { success: false, error: "Failed to save settings" };
  }
};

export const getBorderRadius = async (): Promise<Result<number>> => {
  try {
    const settings = await getSettings();
    return { success: true, data: clampRadius(settings?.borderRadius) };
  } catch (error) {
    console.error("Error reading border radius:", error);
    return { success: false, error: "Failed to read border radius" };
  }
};

export const saveBorderRadius = async (
  radius: number,
): Promise<Result<number>> => {
  try {
    const admin = await isAdmin();
    if (!admin) {
      await logAudit({
        level: "WARNING",
        action: "app_settings_updated",
        category: "settings",
        success: false,
        errorMessage: "Unauthorized: Admin access required",
      });
      return { success: false, error: "Unauthorized: Admin access required" };
    }

    const borderRadius = clampRadius(radius);
    await _persist({ borderRadius });

    await logAudit({
      level: "INFO",
      action: "app_settings_updated",
      category: "settings",
      success: true,
      metadata: { borderRadius },
    });

    revalidatePath("/", "layout");

    return { success: true, data: borderRadius };
  } catch (error) {
    console.error("Error saving border radius:", error);
    await logAudit({
      level: "ERROR",
      action: "app_settings_updated",
      category: "settings",
      success: false,
      errorMessage: "Failed to save border radius",
    });
    return { success: false, error: "Failed to save border radius" };
  }
};
