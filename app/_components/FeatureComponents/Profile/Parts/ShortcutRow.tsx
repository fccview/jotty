"use client";

import { Fragment, KeyboardEvent, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { Label } from "@/app/_components/GlobalComponents/FormElements/label";
import { ESCAPE_CODE } from "@/app/_consts/shortcuts";
import { comboFromEvent, comboKeys, isReservedCombo } from "@/app/_utils/shortcut-utils";

interface ShortcutRowProps {
  inputId: string;
  label: string;
  combo: string;
  isMac: boolean;
  isChanged: boolean;
  refusal?: string;
  onPick: (combo: string) => void;
  onReset: () => void;
}

export const ShortcutRow = ({
  inputId,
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
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Label htmlFor={inputId}>{label}</Label>
          {isChanged && (
            <button
              type="button"
              onClick={onReset}
              className="text-md lg:text-xs text-primary hover:underline"
            >
              {t("settings.default")}
            </button>
          )}
        </div>
        <Button
          id={inputId}
          type="button"
          variant={isRecording ? "soft" : "outline"}
          size="sm"
          onClick={() => setIsRecording(true)}
          onKeyDown={record}
          onBlur={() => setIsRecording(false)}
          aria-label={`${label}: ${isRecording ? t("shortcuts.recording") : t("shortcuts.change")}`}
          className="gap-1"
        >
          {isRecording
            ? t("shortcuts.recording")
            : comboKeys(combo, isMac).map((key, index) => (
                <Fragment key={`${key}-${index}`}>
                  {index > 0 && <span className="text-muted-foreground">+</span>}
                  <kbd className="jotty-kbd">{key}</kbd>
                </Fragment>
              ))}
        </Button>
      </div>
      {refusal && (
        <p className="text-md lg:text-sm text-destructive" role="alert">
          {refusal}
        </p>
      )}
      {isReservedCombo(combo) && (
        <p className="text-md lg:text-sm text-muted-foreground">{t("shortcuts.browserKeeps")}</p>
      )}
    </div>
  );
};
