"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { isThemeRefusal } from "@/app/_consts/theme-studio";

export const useRefusalMessage = () => {
  const t = useTranslations();

  return useCallback(
    (error?: string) =>
      isThemeRefusal(error) ? t(`themeStudio.refusals.${error}`) : t("errors.anUnknownErrorOccurred"),
    [t],
  );
};
