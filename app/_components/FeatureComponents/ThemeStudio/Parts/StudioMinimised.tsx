"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { StudioDock } from "@/app/_consts/theme-studio";
import { isStudioDirty, useThemeStudio } from "@/app/_utils/theme-studio-store";
import { ThemeIcon } from "./ThemeIcon";

const MODELESS_PANEL = '[role="dialog"][aria-modal="false"]';

interface StudioMinimisedProps {
  isSaving: boolean;
  canSave: boolean;
  onSave: () => void;
  onExit: () => void;
}

export const StudioMinimised = ({ isSaving, canSave, onSave, onExit }: StudioMinimisedProps) => {
  const t = useTranslations();
  const draft = useThemeStudio((state) => state.draft);
  const isDirty = useThemeStudio(isStudioDirty);
  const setDock = useThemeStudio((state) => state.setDock);
  const resumeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (document.activeElement?.closest(MODELESS_PANEL)) resumeRef.current?.focus({ preventScroll: true });
  }, []);

  if (!draft) return null;

  const statusKey = !draft.id
    ? "themeStudio.minimisedNew"
    : isDirty
      ? "themeStudio.minimisedUnsaved"
      : "themeStudio.minimisedSaved";

  return (
    <div
      role="region"
      aria-label={t("themeStudio.title")}
      className="jotty-theme-studio-minimised fixed bottom-4 left-[2vw] lg:left-auto lg:right-4 z-50 w-[96vw] lg:w-[320px] space-y-3 rounded-jotty border border-primary/40 bg-background p-4 shadow-lg"
    >
      <button
        ref={resumeRef}
        type="button"
        onClick={() => setDock(StudioDock.DOCKED)}
        className="group flex w-full items-center gap-3 rounded-jotty text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex shrink-0 items-center justify-center rounded-jotty bg-primary p-2">
          <ThemeIcon name={draft.icon} className="h-5 w-5 text-primary-foreground" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium text-foreground group-hover:underline">
            {t("themeStudio.stillEditing", { name: draft.name || t("themeStudio.namePlaceholder") })}
          </span>
          <span className="block text-md lg:text-sm text-muted-foreground">
            {t(statusKey)}
          </span>
        </span>
      </button>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" className="flex-1" onClick={() => setDock(StudioDock.DOCKED)}>
          {t("themeStudio.openStudio")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onExit} disabled={isSaving}>
          {t("themeStudio.exit")}
        </Button>
        <Button size="sm" onClick={onSave} disabled={isSaving || !canSave}>
          {t(isSaving ? "common.saving" : "common.save")}
        </Button>
      </div>
    </div>
  );
};
