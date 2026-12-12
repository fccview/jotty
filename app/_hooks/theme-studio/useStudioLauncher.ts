"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { useCustomThemes } from "@/app/_providers/ThemeProvider";
import { useToast } from "@/app/_providers/ToastProvider";
import { useNavigationGuard } from "@/app/_providers/NavigationGuardProvider";
import { readThemePalette } from "@/app/_server/actions/config";
import { themeOptionsOf } from "@/app/_consts/themes";
import { DEFAULT_THEME_ICON, StudioDock, MAX_THEME_NAME } from "@/app/_consts/theme-studio";
import { cleanColors, completePalette } from "@/app/_utils/theme-colors";
import { isStudioDirty, useThemeStudio, type StudioTheme } from "@/app/_utils/theme-studio-store";

const HOME = "/";

const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

export const useThemePalette = () => {
  const t = useTranslations();
  const { showToast } = useToast();

  return useCallback(
    async (themeId: string) => {
      try {
        const result = await readThemePalette(themeId, prefersDark());
        if (result.success && result.data) return completePalette(cleanColors(result.data));
        console.error("Theme palette could not be read:", result.error);
      } catch (error) {
        console.error("Theme palette request failed:", error);
      }
      showToast({ type: "error", title: t("common.error"), message: t("themeStudio.paletteFailed") });
      return null;
    },
    [showToast, t],
  );
};

export const useStudioLauncher = () => {
  const t = useTranslations();
  const router = useRouter();
  const { user } = useAppMode();
  const { showToast } = useToast();
  const { checkNavigation } = useNavigationGuard();
  const customThemes = useCustomThemes();
  const fetchPalette = useThemePalette();
  const begin = useThemeStudio((state) => state.begin);
  const setDock = useThemeStudio((state) => state.setDock);
  const [isLaunching, setIsLaunching] = useState(false);

  const isBusyElsewhere = () => {
    if (!isStudioDirty(useThemeStudio.getState())) return false;
    setDock(StudioDock.DOCKED);
    showToast({ type: "info", title: t("themeStudio.title"), message: t("themeStudio.finishFirst") });
    return true;
  };

  const launch = async (themeId: string, details: (baseName: string) => Omit<StudioTheme, "colors">) => {
    if (isBusyElsewhere()) return false;
    setIsLaunching(true);
    const colors = await fetchPalette(themeId);
    setIsLaunching(false);
    if (!colors || isBusyElsewhere()) return false;

    const baseName = themeOptionsOf(customThemes).find((option) => option.id === themeId)?.name;
    const theme = { ...details(typeof baseName === "string" ? baseName : themeId), colors };
    checkNavigation(() => {
      if (isBusyElsewhere()) return;
      begin(theme);
      router.push(HOME);
    });
    return true;
  };

  const create = (baseId: string) =>
    launch(baseId, (baseName) => ({
      id: null,
      name: t("themeStudio.remixName", { name: baseName }).slice(0, MAX_THEME_NAME),
      icon: DEFAULT_THEME_ICON,
    }));

  const edit = (themeId: string) => {
    const theme = Object.hasOwn(customThemes, themeId) ? customThemes[themeId] : null;
    if (!theme) return Promise.resolve(false);
    return launch(themeId, () => ({ id: themeId, name: theme.name, icon: theme.icon || DEFAULT_THEME_ICON }));
  };

  return {
    canEdit: Boolean(user?.isAdmin),
    isLaunching,
    isCustom: (themeId: string) => Object.hasOwn(customThemes, themeId),
    create,
    edit,
  };
};
