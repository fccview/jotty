"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Dropdown } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";
import { useThemeOptions } from "@/app/_hooks/settings/useThemeOptions";
import { useThemePalette } from "@/app/_hooks/theme-studio/useStudioLauncher";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";

export const StartFrom = () => {
  const t = useTranslations();
  const options = useThemeOptions();
  const fetchPalette = useThemePalette();
  const replaceColors = useThemeStudio((state) => state.replaceColors);
  const [picked, setPicked] = useState("");

  const load = async (themeId: string) => {
    const colors = await fetchPalette(themeId);
    if (!colors) return;
    replaceColors(colors);
    setPicked(themeId);
  };

  return (
    <div className="px-5 pb-4">
      <label htmlFor="studio-start-from" className="mb-1.5 block text-md lg:text-xs text-muted-foreground">
        {t("themeStudio.startFrom")}
      </label>
      <Dropdown
        id="studio-start-from"
        value={picked}
        options={options}
        onChange={load}
        placeholder={t("themeStudio.startFromPlaceholder")}
        className="w-full"
      />
    </div>
  );
};
