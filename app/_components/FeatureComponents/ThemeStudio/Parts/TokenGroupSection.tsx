"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDown01Icon } from "hugeicons-react";
import { cn } from "@/app/_utils/global-utils";
import { KICKER_CLASS } from "@/app/_consts/styling";
import { THEME_TOKENS, type TokenGroup } from "@/app/_consts/theme-studio";
import { TokenRow } from "./TokenRow";

export const TokenGroupSection = ({ group }: { group: TokenGroup }) => {
  const t = useTranslations();
  const [isOpen, setIsOpen] = useState(true);
  const tokens = THEME_TOKENS.filter((token) => token.group === group);
  const sectionId = `studio-group-${group}`;

  return (
    <section className="border-t border-dashed border-border px-3 py-2">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={sectionId}
        className="flex w-full items-center justify-between rounded-jotty px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={KICKER_CLASS}>{t(`themeStudio.groups.${group}`)}</span>
        <ArrowDown01Icon
          className={cn("h-4 w-4 text-muted-foreground transition-transform", !isOpen && "-rotate-90")}
        />
      </button>
      {isOpen && (
        <div id={sectionId} className="space-y-0.5 pb-1">
          {tokens.map((token) => (
            <TokenRow key={token.name} token={token} />
          ))}
        </div>
      )}
    </section>
  );
};
