"use client";

import { KeyboardEvent, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { ESCAPE_CODE } from "@/app/_consts/shortcuts";
import { comboFromEvent, comboParts, isReservedCombo } from "@/app/_utils/shortcut-utils";
import { cn } from "@/app/_utils/global-utils";

interface ShortcutRowProps {
  label: string;
  combo: string;
  isMac: boolean;
  isChanged: boolean;
  refusal?: string;
  onPick: (combo: string) => void;
  onReset: () => void;
}

export const ShortcutRow = ({
  label,
  combo,
  isMac,
  isChanged,
  refusal,
  onPick,
  onReset,
}: ShortcutRowProps) => {
  const t = useTranslations();
  const [isRecording, setIsRecording] = useState(false);

  const record = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!isRecording) return;
    event.preventDefault();
    event.stopPropagation();

    if (event.code === ESCAPE_CODE) {
      setIsRecording(false);
      return;
    }

    const picked = comboFromEvent(event.nativeEvent, isMac);
    if (!picked) return;

    setIsRecording(false);
    onPick(picked);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0 space-y-1">
        <p className="text-md lg:text-sm font-medium">{label}</p>
        {isReservedCombo(combo) && (
          <p className="text-md lg:text-xs text-muted-foreground">{t("shortcuts.browserKeeps")}</p>
        )}
        {refusal && (
          <p className="text-md lg:text-xs text-destructive" role="alert">
            {refusal}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        {isChanged && (
          <Button variant="ghost" size="sm" onClick={onReset}>
            {t("shortcuts.reset")}
          </Button>
        )}
        <button
          type="button"
          onClick={() => setIsRecording(true)}
          onKeyDown={record}
          onBlur={() => setIsRecording(false)}
          aria-label={`${label}: ${isRecording ? t("shortcuts.recording") : t("shortcuts.change")}`}
          className={cn(
            "flex min-w-[7rem] items-center justify-center gap-1 rounded-jotty border px-2 py-1 text-md lg:text-sm transition-colors",
            isRecording
              ? "border-primary bg-primary/10 text-primary"
              : "border-border hover:bg-accent",
            isChanged && !isRecording && "border-primary/60",
          )}
        >
          {isRecording
            ? t("shortcuts.recording")
            : comboParts(combo, isMac).map((part, index) => (
                <kbd
                  key={`${part}-${index}`}
                  className="min-w-[1.5rem] rounded-jotty border border-border bg-muted px-1.5 py-0.5 text-center font-mono text-md lg:text-xs"
                >
                  {part}
                </kbd>
              ))}
        </button>
      </div>
    </div>
  );
};
