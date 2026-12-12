"use client";

import { useTranslations } from "next-intl";
import { MagicWand01Icon } from "hugeicons-react";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { KICKER_CLASS } from "@/app/_consts/styling";
import { SEED_VARS, ThemeVar, type SeedVar } from "@/app/_consts/theme-studio";
import { generatePalette } from "@/app/_utils/theme-colors";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { ColorSwatch } from "./ColorSwatch";

const SEED_LABELS: Record<SeedVar, string> = {
  [ThemeVar.BACKGROUND]: "themeStudio.seeds.background",
  [ThemeVar.FOREGROUND]: "themeStudio.seeds.text",
  [ThemeVar.PRIMARY]: "themeStudio.seeds.accent",
};

export const SeedPalette = () => {
  const t = useTranslations();
  const colors = useThemeStudio((state) => state.draft?.colors);
  const setColor = useThemeStudio((state) => state.setColor);
  const replaceColors = useThemeStudio((state) => state.replaceColors);

  if (!colors) return null;

  const background = colors[ThemeVar.BACKGROUND];
  const foreground = colors[ThemeVar.FOREGROUND];
  const primary = colors[ThemeVar.PRIMARY];

  const generate = () => {
    if (!background || !foreground || !primary) return;
    replaceColors({ ...colors, ...generatePalette({ background, foreground, primary }) });
  };

  return (
    <section className="px-5 py-4 space-y-3">
      <div>
        <h3 className={KICKER_CLASS}>{t("themeStudio.quickPalette")}</h3>
        <p className="mt-1 text-md lg:text-xs text-muted-foreground">{t("themeStudio.quickPaletteHint")}</p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {SEED_VARS.map((name) => {
          const value = colors[name];
          if (!value) return null;
          const label = t(SEED_LABELS[name]);
          return (
            <div key={name} className="flex flex-col items-center gap-1.5 rounded-jotty border border-border bg-background p-2">
              <ColorSwatch
                id={`studio-seed-${name}`}
                label={label}
                value={value}
                size="lg"
                withHex={false}
                onChange={(next) => setColor(name, next)}
              />
              <span className="text-md lg:text-xs font-medium">{label}</span>
            </div>
          );
        })}
      </div>
      <Button variant="soft" size="sm" className="w-full" onClick={generate}>
        <MagicWand01Icon className="mr-2 h-4 w-4" />
        {t("themeStudio.generate")}
      </Button>
    </section>
  );
};
