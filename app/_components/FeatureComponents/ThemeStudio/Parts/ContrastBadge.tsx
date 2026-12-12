"use client";

import { useTranslations } from "next-intl";
import { Alert02Icon, Tick02Icon } from "hugeicons-react";
import { cn } from "@/app/_utils/global-utils";
import { contrastRatio } from "@/app/_utils/theme-colors";

interface ContrastBadgeProps {
  color: string;
  background: string;
  minimum: number;
  onFix: () => void;
}

export const ContrastBadge = ({ color, background, minimum, onFix }: ContrastBadgeProps) => {
  const t = useTranslations();
  const ratio = contrastRatio(color, background);
  const isReadable = ratio >= minimum;
  const label = t("themeStudio.contrast", { ratio: ratio.toFixed(1) });

  if (isReadable) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground"
        title={t("themeStudio.contrastOk", { minimum })}
      >
        <Tick02Icon className="h-3 w-3" />
        {label}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onFix}
      title={t("themeStudio.contrastFix", { minimum })}
      className={cn(
        "inline-flex items-center gap-1 rounded-jotty px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
        "bg-warning/15 text-warning transition-colors hover:bg-warning/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <Alert02Icon className="h-3 w-3" />
      {label}
      <span className="underline underline-offset-2">{t("themeStudio.fix")}</span>
    </button>
  );
};
