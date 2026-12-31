import { useEffect } from "react";
import { useQuickValue } from "@/app/_hooks/settings/useQuickSetting";
import { QuickSettingId } from "@/app/_consts/quick-settings";
import { NOTE_LINE_HEIGHT_VAR, noteLineHeightToCss } from "@/app/_consts/styling";

export const useNoteLineHeightOverride = () => {
  const noteLineHeight = useQuickValue(QuickSettingId.NOTE_LINE_HEIGHT);

  useEffect(() => {
    const root = document.documentElement;

    if (typeof noteLineHeight === "number") {
      root.style.setProperty(NOTE_LINE_HEIGHT_VAR, noteLineHeightToCss(noteLineHeight));
    } else {
      root.style.removeProperty(NOTE_LINE_HEIGHT_VAR);
    }
  }, [noteLineHeight]);

  return noteLineHeight;
};
