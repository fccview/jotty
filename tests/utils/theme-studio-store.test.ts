import { describe, it, expect, beforeEach } from "vitest";
import { isStudioDirty, useThemeStudio } from "@/app/_utils/theme-studio-store";
import { ThemeVar } from "@/app/_consts/theme-studio";

const THEME = { id: null, name: "Draft", icon: "PaintBrush04Icon", colors: { [ThemeVar.BACKGROUND]: "0 0 0" } };

describe("theme studio store", () => {
  beforeEach(() => {
    useThemeStudio.getState().end();
    useThemeStudio.getState().begin(THEME);
  });

  it("keeps edits made while a save was in flight dirty", () => {
    const { draft: submitted, startedAt } = useThemeStudio.getState();
    useThemeStudio.getState().setDetails({ name: "Draft v2" });

    useThemeStudio.getState().markSaved({ ...submitted!, id: "draft" }, startedAt);

    const state = useThemeStudio.getState();
    expect(state.draft).toMatchObject({ id: "draft", name: "Draft v2" });
    expect(state.baseline).toMatchObject({ id: "draft", name: "Draft" });
    expect(isStudioDirty(state)).toBe(true);
  });

  it("ignores a save that finished after another session started", () => {
    const { draft: submitted, startedAt } = useThemeStudio.getState();
    useThemeStudio.getState().begin({ ...THEME, name: "Other" });

    useThemeStudio.getState().markSaved({ ...submitted!, id: "draft" }, startedAt! - 1);

    expect(useThemeStudio.getState().draft).toMatchObject({ id: null, name: "Other" });
  });
});
