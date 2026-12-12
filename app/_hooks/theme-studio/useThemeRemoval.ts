"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useToast } from "@/app/_providers/ToastProvider";
import { deleteCustomTheme } from "@/app/_server/actions/config";
import { ThemeRefusal } from "@/app/_consts/theme-studio";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { useRefusalMessage } from "./useRefusalMessage";

export const useThemeRemoval = () => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const refusalMessage = useRefusalMessage();
  const [removingId, setRemovingId] = useState<string | null>(null);

  const remove = async (themeId: string) => {
    setRemovingId(themeId);
    try {
      const result = await deleteCustomTheme(themeId);
      if (!result.success) {
        console.error("Theme delete refused:", result.error);
        showToast({ type: "error", title: t("errors.deleteError"), message: refusalMessage(result.error) });
        return;
      }

      const studio = useThemeStudio.getState();
      if (studio.draft?.id === themeId) studio.end();
      router.refresh();
      showToast({ type: "success", title: t("common.success"), message: t("errors.themeDeletedSuccessfully") });
    } catch (error) {
      console.error("Theme delete failed:", error);
      showToast({ type: "error", title: t("errors.deleteError"), message: refusalMessage(ThemeRefusal.DELETE_FAILED) });
    } finally {
      setRemovingId(null);
    }
  };

  return { remove, removingId };
};
