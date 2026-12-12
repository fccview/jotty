"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useToast } from "@/app/_providers/ToastProvider";
import { deleteCustomTheme } from "@/app/_server/actions/config";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";

export const useThemeRemoval = () => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [removingId, setRemovingId] = useState<string | null>(null);

  const remove = async (themeId: string) => {
    setRemovingId(themeId);
    const result = await deleteCustomTheme(themeId);
    setRemovingId(null);

    if (!result.success) {
      console.error("Theme delete refused:", result.error);
      showToast({
        type: "error",
        title: t("errors.deleteError"),
        message: result.error || t("errors.anUnknownErrorOccurred"),
      });
      return;
    }

    const studio = useThemeStudio.getState();
    if (studio.draft?.id === themeId) studio.end();
    router.refresh();
    showToast({ type: "success", title: t("common.success"), message: t("errors.themeDeletedSuccessfully") });
  };

  return { remove, removingId };
};
