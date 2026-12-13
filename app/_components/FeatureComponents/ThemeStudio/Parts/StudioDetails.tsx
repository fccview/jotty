"use client";

import { useTranslations } from "next-intl";
import { MAX_THEME_NAME } from "@/app/_consts/theme-studio";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { IconPicker } from "./IconPicker";

export const StudioDetails = () => {
  const t = useTranslations();
  const name = useThemeStudio((state) => state.draft?.name ?? "");
  const icon = useThemeStudio((state) => state.draft?.icon ?? "");
  const setDetails = useThemeStudio((state) => state.setDetails);

  return (
    <div className="flex items-center gap-2 px-5 pt-4">
      <IconPicker value={icon} onChange={(next) => setDetails({ icon: next })} />
      <input
        type="text"
        value={name}
        maxLength={MAX_THEME_NAME}
        onChange={(event) => setDetails({ name: event.target.value })}
        placeholder={t("themeStudio.namePlaceholder")}
        aria-label={t("admin.themeName")}
        className="h-10 min-w-0 flex-1 rounded-jotty border border-input bg-background px-3 text-md lg:text-sm font-medium focus:outline-none focus:ring-1 focus:ring-ring"
      />
    </div>
  );
};
