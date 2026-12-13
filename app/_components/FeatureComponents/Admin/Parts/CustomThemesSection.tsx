"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Add01Icon, Delete03Icon, PencilEdit02Icon } from "hugeicons-react";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { FormWrapper } from "@/app/_components/GlobalComponents/FormElements/FormWrapper";
import { ConfirmModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal";
import { useCustomThemes } from "@/app/_providers/ThemeProvider";
import { useQuickValue } from "@/app/_hooks/settings/useQuickSetting";
import { useStudioLauncher } from "@/app/_hooks/theme-studio/useStudioLauncher";
import { useThemeRemoval } from "@/app/_hooks/theme-studio/useThemeRemoval";
import { QuickSettingId } from "@/app/_consts/quick-settings";
import { ThemeIcon } from "@/app/_components/FeatureComponents/ThemeStudio/Parts/ThemeIcon";
import { ThemeVar } from "@/app/_consts/theme-studio";
import { toTriplet } from "@/app/_utils/theme-colors";

const STRIP = [ThemeVar.BACKGROUND, ThemeVar.CARD, ThemeVar.MUTED, ThemeVar.FOREGROUND, ThemeVar.PRIMARY];

const ColorStrip = ({ colors }: { colors: Record<string, string> }) => (
  <div className="flex h-10 overflow-hidden rounded-jotty border border-border">
    {STRIP.map((name) => {
      const triplet = toTriplet(colors[name]);
      return (
        <span
          key={name}
          className="flex-1"
          style={{ backgroundColor: triplet ? `rgb(${triplet})` : "transparent" }}
        />
      );
    })}
  </div>
);

export const CustomThemesSection = () => {
  const t = useTranslations();
  const customThemes = useCustomThemes();
  const currentTheme = useQuickValue(QuickSettingId.THEME);
  const { create, edit, isLaunching } = useStudioLauncher();
  const { remove, removingId } = useThemeRemoval();
  const [doomedId, setDoomedId] = useState<string | null>(null);
  const entries = Object.entries(customThemes);
  const doomed = doomedId && Object.hasOwn(customThemes, doomedId) ? customThemes[doomedId] : null;

  return (
    <FormWrapper
      title={t("admin.customThemes")}
      action={
        <Button onClick={() => create(currentTheme)} disabled={isLaunching} size="sm">
          <Add01Icon className="mr-2 h-3 w-3" />
          {t("admin.createTheme")}
        </Button>
      }
    >
      <p className="text-md lg:text-xs text-muted-foreground">{t("themeStudio.adminHint")}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {entries.map(([id, theme]) => (
          <div key={id} className="space-y-3 rounded-jotty border border-border bg-muted/30 p-3">
            <ColorStrip colors={theme.colors} />
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <ThemeIcon name={theme.icon} className="h-4 w-4 shrink-0" />
                <span className="truncate text-md lg:text-sm font-medium">{theme.name}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => edit(id)}
                  disabled={isLaunching}
                  className="h-7 w-7 p-0"
                  aria-label={t("themeStudio.editTheme")}
                  title={t("themeStudio.editTheme")}
                >
                  <PencilEdit02Icon className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDoomedId(id)}
                  disabled={removingId === id}
                  className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                  aria-label={t("common.delete")}
                  title={t("common.delete")}
                >
                  <Delete03Icon className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
        ))}
        {!entries.length && (
          <p className="col-span-full py-4 text-center text-md lg:text-sm text-muted-foreground">
            {t("admin.noCustomThemesYet")}
          </p>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(doomed)}
        onClose={() => setDoomedId(null)}
        onConfirm={() => doomedId && remove(doomedId)}
        title={t("themeStudio.deleteTitle")}
        message={t("themeStudio.deleteMessage", { name: doomed?.name ?? "" })}
        confirmText={t("common.delete")}
        variant="destructive"
      />
    </FormWrapper>
  );
};
