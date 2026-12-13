"use client";

import { useTranslations } from "next-intl";
import { ArrowTurnBackwardIcon, ArrowTurnForwardIcon } from "hugeicons-react";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";

interface StudioFooterProps {
  isSaving: boolean;
  canSave: boolean;
  onSave: () => void;
  onExit: () => void;
}

const HISTORY_BUTTON =
  "flex h-9 w-9 items-center justify-center rounded-jotty text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const StudioFooter = ({ isSaving, canSave, onSave, onExit }: StudioFooterProps) => {
  const t = useTranslations();
  const canUndo = useThemeStudio((state) => state.past.length > 0);
  const canRedo = useThemeStudio((state) => state.future.length > 0);
  const undo = useThemeStudio((state) => state.undo);
  const redo = useThemeStudio((state) => state.redo);

  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={undo} disabled={!canUndo} className={HISTORY_BUTTON} title={t("themeStudio.undo")} aria-label={t("themeStudio.undo")}>
        <ArrowTurnBackwardIcon className="h-4 w-4" />
      </button>
      <button type="button" onClick={redo} disabled={!canRedo} className={HISTORY_BUTTON} title={t("themeStudio.redo")} aria-label={t("themeStudio.redo")}>
        <ArrowTurnForwardIcon className="h-4 w-4" />
      </button>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={onExit} disabled={isSaving}>
          {t("themeStudio.exit")}
        </Button>
        <Button size="sm" onClick={onSave} disabled={isSaving || !canSave}>
          {t(isSaving ? "common.saving" : "common.save")}
        </Button>
      </div>
    </div>
  );
};
