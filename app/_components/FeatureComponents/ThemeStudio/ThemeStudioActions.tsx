"use client";

import { useTranslations } from "next-intl";
import { Add01Icon, PencilEdit02Icon } from "hugeicons-react";
import { cn } from "@/app/_utils/global-utils";
import { useStudioLauncher } from "@/app/_hooks/theme-studio/useStudioLauncher";

interface ThemeStudioActionsProps {
  themeId: string;
  onLaunch?: () => void;
  className?: string;
}

const ACTION_CLASS =
  "inline-flex items-center gap-1.5 rounded-jotty text-md lg:text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export const ThemeStudioActions = ({ themeId, onLaunch, className }: ThemeStudioActionsProps) => {
  const t = useTranslations();
  const { canEdit, isLaunching, isCustom, create, edit } = useStudioLauncher();

  if (!canEdit) return null;

  const run = async (launch: (id: string) => Promise<boolean>) => {
    if (await launch(themeId)) onLaunch?.();
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      {isCustom(themeId) && (
        <button type="button" className={ACTION_CLASS} disabled={isLaunching} onClick={() => run(edit)}>
          <PencilEdit02Icon className="h-3.5 w-3.5" />
          {t("themeStudio.editTheme")}
        </button>
      )}
      <button type="button" className={ACTION_CLASS} disabled={isLaunching} onClick={() => run(create)}>
        <Add01Icon className="h-3.5 w-3.5" />
        {t("themeStudio.newFromThis")}
      </button>
    </div>
  );
};
