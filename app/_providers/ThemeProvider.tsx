"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { PUBLIC_ROUTE_PREFIX } from "@/app/_consts/sharing";
import { resolveTheme } from "@/app/_utils/settings-store";
import { useQuickValue } from "@/app/_hooks/settings/useQuickSetting";
import { QuickSettingId, SYSTEM_THEME } from "@/app/_consts/quick-settings";
import {
  BUILT_IN_THEMES,
  CUSTOM_THEME_INIT_STYLE_ID,
  CUSTOM_THEME_STYLE_ID,
  isKnownTheme,
} from "@/app/_consts/themes";
import { useAppMode } from "./AppModeProvider";
import { useRadiusOverride } from "@/app/_hooks/useRadiusOverride";
import { useNoteFontSizeOverride } from "@/app/_hooks/useNoteFontSizeOverride";
import { useNoteLineHeightOverride } from "@/app/_hooks/useNoteLineHeightOverride";
import { useBodyCookieSync } from "@/app/_hooks/browse/useBodyCookieSync";
import { syncThemeColorMeta } from "@/app/_utils/theme-color-utils";
import { toTriplet } from "@/app/_utils/theme-colors";
import type { CustomThemeConfig } from "@/app/_types";

type CustomThemes = CustomThemeConfig["custom-themes"];

const CUSTOM_CSS_STYLE_ID = "custom-css-styles";
const CSS_UPDATED_EVENT = "css-updated";
const NO_THEMES: CustomThemes = {};
const BUILT_IN_IDS: string[] = BUILT_IN_THEMES.map((theme) => theme.id);

const CustomThemesContext = createContext<CustomThemes>(NO_THEMES);

export const useCustomThemes = () => useContext(CustomThemesContext);

const styleElement = (id: string) => {
  const existing = document.getElementById(id);
  if (existing instanceof HTMLStyleElement) return existing;
  const created = document.createElement("style");
  created.id = id;
  document.head.appendChild(created);
  return created;
};

const declarationsOf = (colors: Record<string, string>) =>
  Object.entries(colors)
    .map(([name, value]) => `${name}: ${toTriplet(value) ?? value};`)
    .join(" ");

const useCustomCss = () => {
  const [customCss, setCustomCss] = useState("");

  useEffect(() => {
    const fetchCss = async () => {
      try {
        const response = await fetch(`/api/custom-css?t=${Date.now()}`);
        if (response.ok) setCustomCss(await response.text());
      } catch (error) {
        console.error("Failed to load custom CSS:", error);
      }
    };

    fetchCss();
    window.addEventListener(CSS_UPDATED_EVENT, fetchCss);
    return () => window.removeEventListener(CSS_UPDATED_EVENT, fetchCss);
  }, []);

  useEffect(() => {
    if (!customCss) return;
    styleElement(CUSTOM_CSS_STYLE_ID).textContent = customCss;
    syncThemeColorMeta();
  }, [customCss]);
};

const useResolvedTheme = (customThemes: CustomThemes) => {
  const { isRwMarkable } = useAppMode();
  const chosen = useQuickValue(QuickSettingId.THEME);
  const theme = isKnownTheme(chosen, customThemes) ? chosen : SYSTEM_THEME;
  const [resolved, setResolved] = useState(() => resolveTheme(theme, isRwMarkable));

  useEffect(() => {
    const update = () => setResolved(resolveTheme(theme, isRwMarkable));
    update();
    if (theme !== SYSTEM_THEME) return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, [theme, isRwMarkable]);

  return resolved;
};

interface ThemeProviderProps {
  children: React.ReactNode;
  customThemes?: CustomThemes;
}

export const ThemeProvider = ({ children, customThemes = NO_THEMES }: ThemeProviderProps) => {
  const followsViewer = !usePathname()?.startsWith(PUBLIC_ROUTE_PREFIX);
  const resolvedTheme = useResolvedTheme(customThemes);
  const appliedClass = useRef<string | null>(null);
  const viewerColors = Object.hasOwn(customThemes, resolvedTheme)
    ? customThemes[resolvedTheme].colors
    : null;

  useRadiusOverride();
  useNoteFontSizeOverride();
  useNoteLineHeightOverride();
  useBodyCookieSync();
  useCustomCss();

  useEffect(() => {
    const root = document.documentElement;
    const stale = [...BUILT_IN_IDS, ...Object.keys(customThemes), appliedClass.current];
    root.classList.remove(...stale.filter((id): id is string => Boolean(id)));
    appliedClass.current = followsViewer ? resolvedTheme : null;
    if (followsViewer) root.classList.add(resolvedTheme);

    if (followsViewer && viewerColors) {
      styleElement(CUSTOM_THEME_STYLE_ID).textContent = `:where(:root).${resolvedTheme} { ${declarationsOf(viewerColors)} }`;
    }

    document.getElementById(CUSTOM_THEME_INIT_STYLE_ID)?.remove();
    syncThemeColorMeta();
  }, [resolvedTheme, viewerColors, customThemes, followsViewer]);

  return <CustomThemesContext.Provider value={customThemes}>{children}</CustomThemesContext.Provider>;
};
