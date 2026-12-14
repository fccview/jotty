"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { ShortcutId } from "@/app/_consts/shortcuts";
import { comboLabel, isMacPlatform, resolveBindings } from "@/app/_utils/shortcut-utils";

export const useIsMac = () => {
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(isMacPlatform());
  }, []);

  return isMac;
};

export const useShortcutBindings = () => {
  const { user } = useAppMode();
  const isMac = useIsMac();
  const bindings = useMemo(() => resolveBindings(user?.shortcuts), [user?.shortcuts]);

  const labelOf = useCallback(
    (id: ShortcutId) => comboLabel(bindings[id], isMac),
    [bindings, isMac],
  );

  return { bindings, labelOf, isMac };
};
