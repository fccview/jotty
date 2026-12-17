import { useEffect } from "react";
import { SHORTCUTS } from "@/app/_consts/shortcuts";
import { ShortcutId, ShortcutScope } from "@/app/_types/shortcuts";
import { isMacPlatform, matchesCombo, parseCombo } from "@/app/_utils/shortcut-utils";
import { useShortcutBindings } from "@/app/_hooks/useShortcutBindings";
import { isImeComposing } from "@/app/_utils/keyboard-utils";

type Shortcut = {
  id: ShortcutId;
  handler: (event: KeyboardEvent) => void;
};

const EDITABLE_TAGS = ["INPUT", "TEXTAREA", "SELECT"];

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || EDITABLE_TAGS.includes(target.tagName));

export const useShortcuts = (shortcuts: Shortcut[]) => {
  const { bindings } = useShortcutBindings();

  useEffect(() => {
    const isMac = isMacPlatform();
    const armed = shortcuts.map((shortcut) => ({
      ...shortcut,
      combo: parseCombo(bindings[shortcut.id]),
      scope: SHORTCUTS[shortcut.id].scope,
    }));

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return;
      const isTyping = isEditableTarget(event.target);
      const shortcut = armed.find(
        (s) =>
          s.combo &&
          matchesCombo(event, s.combo, isMac) &&
          !(s.scope === ShortcutScope.BROWSE && isTyping) &&
          !(s.scope === ShortcutScope.EDITOR && !isTyping),
      );

      if (shortcut) {
        event.preventDefault();
        event.stopPropagation();
        shortcut.handler(event);
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [shortcuts, bindings]);
};
