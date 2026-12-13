"use client";

import { useTranslations } from "next-intl";
import { Popover } from "@/app/_components/GlobalComponents/Dropdowns/Popover";
import { THEME_ICONS } from "@/app/_consts/themes";
import { cn } from "@/app/_utils/global-utils";
import { ThemeIcon } from "./ThemeIcon";

interface IconPickerProps {
  value: string;
  onChange: (icon: string) => void;
}

export const IconPicker = ({ value, onChange }: IconPickerProps) => {
  const t = useTranslations();

  return (
    <Popover
      menuClassName="p-2 w-56"
      trigger={({ toggle, isOpen }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          aria-label={t("themeStudio.pickIcon")}
          title={t("themeStudio.pickIcon")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-jotty border border-border bg-background text-primary transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ThemeIcon name={value} className="h-5 w-5" />
        </button>
      )}
    >
      {(close) => (
        <div className="grid grid-cols-6 gap-1">
          {Object.entries(THEME_ICONS).map(([name, Icon]) => (
            <button
              key={name}
              type="button"
              title={t(`themeStudio.icons.${name}`)}
              aria-label={t(`themeStudio.icons.${name}`)}
              aria-pressed={name === value}
              onClick={() => {
                onChange(name);
                close();
              }}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-jotty transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                name === value && "bg-primary/15 text-primary",
              )}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
};
