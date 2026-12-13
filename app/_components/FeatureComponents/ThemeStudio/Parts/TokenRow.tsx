"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { RotateLeft01Icon, Target02Icon } from "hugeicons-react";
import { cn } from "@/app/_utils/global-utils";
import { TEXT_CONTRAST, type ThemeToken } from "@/app/_consts/theme-studio";
import { readableOn } from "@/app/_utils/theme-colors";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { ColorSwatch } from "./ColorSwatch";
import { ContrastBadge } from "./ContrastBadge";

const ICON_BUTTON =
  "flex h-7 w-7 items-center justify-center rounded-jotty text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const tokenKeyOf = (token: ThemeToken) => token.name.slice(2);

export const TokenRow = ({ token }: { token: ThemeToken }) => {
  const t = useTranslations();
  const value = useThemeStudio((state) => state.draft?.colors[token.name]);
  const background = useThemeStudio((state) => (token.on ? state.draft?.colors[token.on] : undefined));
  const original = useThemeStudio((state) => state.baseline?.colors[token.name]);
  const isSpotlit = useThemeStudio((state) => state.spotlight === token.name);
  const setColor = useThemeStudio((state) => state.setColor);
  const setSpotlight = useThemeStudio((state) => state.setSpotlight);
  const pointer = useRef("");

  useEffect(
    () => () => {
      if (useThemeStudio.getState().spotlight === token.name) setSpotlight(null);
    },
    [token.name, setSpotlight],
  );

  if (!value) return null;

  const key = tokenKeyOf(token);
  const label = t(`themeStudio.tokens.${key}`);
  const minimum = token.minContrast ?? TEXT_CONTRAST;
  const spotlight = (isOn: boolean) => setSpotlight(isOn ? token.name : null);

  return (
    <div
      className={cn(
        "group flex items-center gap-3 rounded-jotty px-2 py-1.5 transition-colors",
        isSpotlit ? "bg-primary/10" : "hover:bg-muted/60",
      )}
    >
      <div className="min-w-0 flex-1">
        <label htmlFor={`studio-${key}`} className="block truncate text-md lg:text-sm font-medium">
          {label}
        </label>
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="font-mono text-[11px] text-muted-foreground">{token.name}</span>
          {background && (
            <ContrastBadge
              color={value}
              background={background}
              minimum={minimum}
              onFix={() => setColor(token.name, readableOn(background, value, minimum))}
            />
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          title={t("themeStudio.resetToken")}
          aria-label={t("themeStudio.resetToken")}
          onClick={() => original && setColor(token.name, original)}
          className={cn(ICON_BUTTON, (!original || original === value) && "invisible")}
        >
          <RotateLeft01Icon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={t("themeStudio.spotlight")}
          aria-label={t("themeStudio.spotlight")}
          aria-pressed={isSpotlit}
          onPointerEnter={(event) => event.pointerType === "mouse" && spotlight(true)}
          onPointerLeave={(event) => event.pointerType === "mouse" && spotlight(false)}
          onPointerDown={(event) => (pointer.current = event.pointerType)}
          onClick={(event) => (event.detail === 0 || pointer.current !== "mouse") && spotlight(!isSpotlit)}
          onBlur={() => spotlight(false)}
          className={cn(ICON_BUTTON, isSpotlit && "bg-primary/15 text-primary")}
        >
          <Target02Icon className="h-3.5 w-3.5" />
        </button>
      </div>

      <ColorSwatch id={`studio-${key}`} label={label} value={value} onChange={(next) => setColor(token.name, next)} />
    </div>
  );
};
