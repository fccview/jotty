"use client";

import { useEffect, useRef, useState } from "react";
import {
  SPOTLIGHT_BLINK_MS,
  SPOTLIGHT_COLOR,
  STUDIO_ATTR,
  type ThemeColors,
} from "@/app/_consts/theme-studio";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { syncThemeColorMeta } from "@/app/_utils/theme-color-utils";

const IMPORTANT = "important";

const useBlink = (isOn: boolean) => {
  const [blink, setBlink] = useState(false);

  useEffect(() => {
    setBlink(isOn);
    if (!isOn) return;
    const timer = setInterval(() => setBlink((value) => !value), SPOTLIGHT_BLINK_MS);
    return () => clearInterval(timer);
  }, [isOn]);

  return blink;
};

export const useStudioCanvas = () => {
  const colors = useThemeStudio((state) => state.draft?.colors);
  const dock = useThemeStudio((state) => state.dock);
  const spotlight = useThemeStudio((state) => state.spotlight);
  const blink = useBlink(Boolean(spotlight));
  const painted = useRef<Set<string>>(new Set());

  useEffect(() => {
    const root = document.documentElement;
    const shown: ThemeColors = { ...colors };
    if (spotlight && blink) shown[spotlight] = SPOTLIGHT_COLOR;

    const names = new Set(Object.keys(shown));
    painted.current.forEach((name) => {
      if (!names.has(name)) root.style.removeProperty(name);
    });
    Object.entries(shown).forEach(([name, value]) => root.style.setProperty(name, value, IMPORTANT));
    painted.current = names;
    syncThemeColorMeta();
  }, [colors, spotlight, blink]);

  useEffect(() => {
    const root = document.documentElement;
    if (colors) root.setAttribute(STUDIO_ATTR, dock);
    else root.removeAttribute(STUDIO_ATTR);
  }, [colors, dock]);

  useEffect(
    () => () => {
      const root = document.documentElement;
      painted.current.forEach((name) => root.style.removeProperty(name));
      painted.current.clear();
      root.removeAttribute(STUDIO_ATTR);
      syncThemeColorMeta();
    },
    [],
  );
};
