import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { StudioDock, ThemeVar, type ThemeColors } from "@/app/_consts/theme-studio";
import { sameColors } from "@/app/_utils/theme-colors";

export interface StudioTheme {
  id: string | null;
  name: string;
  icon: string;
  colors: ThemeColors;
}

interface StudioState {
  draft: StudioTheme | null;
  baseline: StudioTheme | null;
  startedAt: number | null;
  past: ThemeColors[];
  future: ThemeColors[];
  lastEdit: { name: string; at: number } | null;
  dock: StudioDock;
  spotlight: ThemeVar | null;
  begin: (theme: StudioTheme) => void;
  setColor: (name: ThemeVar, value: string) => void;
  replaceColors: (colors: ThemeColors) => void;
  setDetails: (details: Partial<Pick<StudioTheme, "name" | "icon">>) => void;
  undo: () => void;
  redo: () => void;
  markSaved: (saved: StudioTheme, startedAt: number | null) => void;
  end: () => void;
  setDock: (dock: StudioDock) => void;
  setSpotlight: (name: ThemeVar | null) => void;
}

const HISTORY_LIMIT = 100;
const COALESCE_MS = 700;
const STORE_NAME = "jotty-theme-studio";

const remember = (past: ThemeColors[], colors: ThemeColors) => [...past, colors].slice(-HISTORY_LIMIT);

const idle = {
  draft: null,
  baseline: null,
  startedAt: null,
  past: [],
  future: [],
  lastEdit: null,
  spotlight: null,
};

export const useThemeStudio = create<StudioState>()(
  persist(
    (set) => ({
      ...idle,
      dock: StudioDock.DOCKED,
      begin: (theme) =>
        set({ ...idle, draft: theme, baseline: theme, startedAt: Date.now(), dock: StudioDock.DOCKED }),
      setColor: (name, value) =>
        set(({ draft, past, lastEdit }) => {
          if (!draft || draft.colors[name] === value) return {};
          const now = Date.now();
          const coalesce = lastEdit?.name === name && now - lastEdit.at < COALESCE_MS;
          return {
            draft: { ...draft, colors: { ...draft.colors, [name]: value } },
            past: coalesce ? past : remember(past, draft.colors),
            future: [],
            lastEdit: { name, at: now },
          };
        }),
      replaceColors: (colors) =>
        set(({ draft, past }) => {
          if (!draft || sameColors(draft.colors, colors)) return {};
          return {
            draft: { ...draft, colors },
            past: remember(past, draft.colors),
            future: [],
            lastEdit: null,
          };
        }),
      setDetails: (details) => set(({ draft }) => (draft ? { draft: { ...draft, ...details } } : {})),
      undo: () =>
        set(({ draft, past, future }) => {
          const previous = past[past.length - 1];
          if (!draft || !previous) return {};
          return {
            draft: { ...draft, colors: previous },
            past: past.slice(0, -1),
            future: [draft.colors, ...future],
            lastEdit: null,
          };
        }),
      redo: () =>
        set(({ draft, past, future }) => {
          const [next, ...rest] = future;
          if (!draft || !next) return {};
          return {
            draft: { ...draft, colors: next },
            past: remember(past, draft.colors),
            future: rest,
            lastEdit: null,
          };
        }),
      markSaved: (saved, startedAt) =>
        set((state) => {
          if (!state.draft || state.startedAt !== startedAt) return {};
          return { draft: { ...state.draft, id: saved.id }, baseline: saved };
        }),
      end: () => set(idle),
      setDock: (dock) => set({ dock }),
      setSpotlight: (spotlight) => set({ spotlight }),
    }),
    {
      name: STORE_NAME,
      storage: createJSONStorage(() => sessionStorage),
      partialize: ({ draft, baseline, startedAt, dock }) => ({ draft, baseline, startedAt, dock }),
      skipHydration: true,
    },
  ),
);

export const isStudioDirty = ({ draft, baseline }: Pick<StudioState, "draft" | "baseline">) =>
  Boolean(
    draft &&
      baseline &&
      (draft.name !== baseline.name ||
        draft.icon !== baseline.icon ||
        !sameColors(draft.colors, baseline.colors)),
  );
