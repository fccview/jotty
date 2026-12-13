"use client";

import { useTranslations } from "next-intl";
import { Alert02Icon } from "hugeicons-react";
import { TEXT_CONTRAST, THEME_TOKENS, type ThemeColors } from "@/app/_consts/theme-studio";
import { contrastRatio, readableOn } from "@/app/_utils/theme-colors";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";

const unreadable = (colors: ThemeColors) =>
  THEME_TOKENS.filter(({ name, on, minContrast = TEXT_CONTRAST }) => {
    const color = colors[name];
    const background = on && colors[on];
    return color && background && contrastRatio(color, background) < minContrast;
  });

export const ContrastSummary = () => {
  const t = useTranslations();
  const colors = useThemeStudio((state) => state.draft?.colors);
  const replaceColors = useThemeStudio((state) => state.replaceColors);

  if (!colors) return null;
  const failing = unreadable(colors);
  if (!failing.length) return null;

  const fixAll = () => {
    const fixed = { ...colors };
    THEME_TOKENS.forEach(({ name, on, minContrast = TEXT_CONTRAST }) => {
      const color = fixed[name];
      const background = on && fixed[on];
      if (color && background) fixed[name] = readableOn(background, color, minContrast);
    });
    replaceColors(fixed);
  };

  return (
    <div className="mx-5 mb-4 flex items-center gap-3 rounded-jotty border border-warning/40 bg-warning/10 px-3 py-2">
      <Alert02Icon className="h-4 w-4 shrink-0 text-warning" />
      <p className="flex-1 text-md lg:text-xs">{t("themeStudio.hardToRead", { count: failing.length })}</p>
      <button
        type="button"
        onClick={fixAll}
        className="shrink-0 rounded-jotty text-md lg:text-xs font-medium text-warning underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("themeStudio.fixAll")}
      </button>
    </div>
  );
};
