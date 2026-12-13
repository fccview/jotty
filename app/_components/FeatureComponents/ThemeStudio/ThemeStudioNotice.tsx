"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { StudioDock } from "@/app/_consts/theme-studio";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { ThemeIcon } from "./Parts/ThemeIcon";

export const useIsEditingTheme = () => useThemeStudio((state) => state.draft !== null);

export const ThemeStudioNotice = ({ onContinue }: { onContinue?: () => void }) => {
  const t = useTranslations();
  const draft = useThemeStudio((state) => state.draft);
  const setDock = useThemeStudio((state) => state.setDock);

  if (!draft) return null;

  const resume = () => {
    setDock(StudioDock.DOCKED);
    onContinue?.();
  };

  return (
    <div className="flex items-center gap-3 rounded-jotty border border-primary/40 bg-primary/5 p-3">
      <span className="flex shrink-0 items-center justify-center rounded-jotty bg-primary p-2">
        <ThemeIcon name={draft.icon} className="h-4 w-4 text-primary-foreground" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-md lg:text-sm font-medium">
          {t("themeStudio.currentlyEditing", { name: draft.name || t("themeStudio.namePlaceholder") })}
        </p>
        <p className="text-md lg:text-xs text-muted-foreground">{t("themeStudio.switchLocked")}</p>
      </div>
      <Button size="sm" onClick={resume} className="shrink-0">
        {t("themeStudio.continueEditing")}
      </Button>
    </div>
  );
};
