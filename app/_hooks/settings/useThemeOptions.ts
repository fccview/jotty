"use client";

import { useMemo } from "react";
import { themeOptionsOf } from "@/app/_consts/themes";
import { useCustomThemes } from "@/app/_providers/ThemeProvider";
import { DropdownOption } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";

export const useThemeOptions = (): DropdownOption[] => {
  const customThemes = useCustomThemes();
  return useMemo(() => themeOptionsOf(customThemes), [customThemes]);
};
