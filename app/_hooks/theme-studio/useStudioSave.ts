"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useToast } from "@/app/_providers/ToastProvider";
import { useQuickSetting } from "@/app/_hooks/settings/useQuickSetting";
import { QuickSettingId } from "@/app/_consts/quick-settings";
import { saveCustomTheme } from "@/app/_server/actions/config";
import { ThemeRefusal } from "@/app/_consts/theme-studio";
import { isStudioDirty, useThemeStudio } from "@/app/_utils/theme-studio-store";
import { useRefusalMessage } from "./useRefusalMessage";

export const useStudioSave = () => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const refusalMessage = useRefusalMessage();
  const theme = useQuickSetting(QuickSettingId.THEME);
  const isNew = useThemeStudio((state) => !state.draft?.id);
  const isDirty = useThemeStudio(isStudioDirty);
  const markSaved = useThemeStudio((state) => state.markSaved);
  const [isSaving, setIsSaving] = useState(false);

  const wear = (themeId: string) => {
    if (theme.accountValue === themeId) theme.reset();
    else theme.set(themeId);
  };

  const save = async () => {
    const { draft: submitted, startedAt } = useThemeStudio.getState();
    if (!submitted) return;
    if (!submitted.name.trim()) {
      showToast({ type: "error", title: t("errors.validationError"), message: t("errors.themeNameRequired") });
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveCustomTheme(submitted);
      if (!result.success || !result.data) {
        console.error("Theme save refused:", result.error);
        showToast({ type: "error", title: t("errors.saveError"), message: refusalMessage(result.error) });
        return;
      }

      markSaved({ ...submitted, id: result.data.id }, startedAt);
      wear(result.data.id);
      router.refresh();
      showToast({
        type: "success",
        title: t("themeStudio.saved"),
        message: t("themeStudio.savedMessage", { name: submitted.name.trim() }),
      });
    } catch (error) {
      console.error("Theme save failed:", error);
      showToast({ type: "error", title: t("errors.saveError"), message: refusalMessage(ThemeRefusal.SAVE_FAILED) });
    } finally {
      setIsSaving(false);
    }
  };

  return { save, isSaving, isDirty, isNew };
};
