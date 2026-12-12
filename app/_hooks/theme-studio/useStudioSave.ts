"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useToast } from "@/app/_providers/ToastProvider";
import { useQuickSetting } from "@/app/_hooks/settings/useQuickSetting";
import { QuickSettingId } from "@/app/_consts/quick-settings";
import { saveCustomTheme } from "@/app/_server/actions/config";
import { isStudioDirty, useThemeStudio } from "@/app/_utils/theme-studio-store";

export const useStudioSave = () => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const theme = useQuickSetting(QuickSettingId.THEME);
  const draft = useThemeStudio((state) => state.draft);
  const isDirty = useThemeStudio(isStudioDirty);
  const markSaved = useThemeStudio((state) => state.markSaved);
  const [isSaving, setIsSaving] = useState(false);

  const wear = (themeId: string) => {
    if (theme.accountValue === themeId) theme.reset();
    else theme.set(themeId);
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      showToast({ type: "error", title: t("errors.validationError"), message: t("errors.themeNameRequired") });
      return;
    }

    setIsSaving(true);
    const result = await saveCustomTheme(draft);
    setIsSaving(false);

    if (!result.success || !result.data) {
      console.error("Theme save refused:", result.error);
      showToast({
        type: "error",
        title: t("errors.saveError"),
        message: result.error || t("errors.anUnknownErrorOccurred"),
      });
      return;
    }

    markSaved(result.data.id);
    wear(result.data.id);
    router.refresh();
    showToast({ type: "success", title: t("themeStudio.saved"), message: t("themeStudio.savedMessage", { name: draft.name.trim() }) });
  };

  return { save, isSaving, isDirty, isNew: !draft?.id };
};
