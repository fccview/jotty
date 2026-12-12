"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/app/_utils/global-utils";
import { isStudioDirty, useThemeStudio } from "@/app/_utils/theme-studio-store";

export const StudioKicker = () => {
  const t = useTranslations();
  const isNew = useThemeStudio((state) => !state.draft?.id);
  const isDirty = useThemeStudio(isStudioDirty);

  return (
    <>
      <span>{t("themeStudio.title")}</span>
      <span>· {t(isNew ? "themeStudio.newTheme" : "themeStudio.editing")}</span>
      <span
        className={cn("h-1.5 w-1.5 rounded-full bg-primary transition-opacity", isDirty ? "opacity-100" : "opacity-0")}
        title={t("themeStudio.unsaved")}
        aria-label={isDirty ? t("themeStudio.unsaved") : undefined}
      />
    </>
  );
};
