import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockFs, resetAllMocks } from "../setup";

const mockGetCurrentUser = vi.fn();
const mockLogAudit = vi.fn();
const mockWriteJson = vi.fn();
const mockBroadcast = vi.fn();
const mockLock = vi.fn();

vi.mock("@/app/_server/actions/users", () => ({
  getCurrentUser: (...args: unknown[]) => mockGetCurrentUser(...args),
}));

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}));

vi.mock("@/app/_server/actions/file", () => ({
  writeJsonFile: (...args: unknown[]) => mockWriteJson(...args),
}));

vi.mock("@/app/_server/actions/ws/broadcast", () => ({
  broadcast: (...args: unknown[]) => mockBroadcast(...args),
}));

vi.mock("@/app/_server/actions/lib/file-lock", () => ({
  withFileLock: (filePath: string, errand: () => Promise<unknown>) => {
    mockLock(filePath);
    return errand();
  },
}));

import {
  saveCustomTheme,
  deleteCustomTheme,
  readThemePalette,
} from "@/app/_server/actions/config/themes";

const ADMIN = { username: "fccview", isAdmin: true };
const PLEB = { username: "guest", isAdmin: false };

const config = (themes: Record<string, unknown> = {}) => JSON.stringify({ "custom-themes": themes });

const COLORS = { "--background": "#282a36", "--foreground": "248 248 242", "--primary": "rgb(189, 147, 249)" };

const written = () => mockWriteJson.mock.calls.at(-1)?.[0];

describe("custom theme actions", () => {
  beforeEach(() => {
    resetAllMocks();
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    mockLogAudit.mockResolvedValue(undefined);
    mockWriteJson.mockReset().mockResolvedValue(undefined);
    mockBroadcast.mockReset().mockResolvedValue(undefined);
    mockLock.mockReset();
    mockFs.readFile.mockReset().mockResolvedValue(config());
  });

  it("refuses non admins without touching the file", async () => {
    mockGetCurrentUser.mockResolvedValue(PLEB);

    expect((await saveCustomTheme({ name: "Mine", colors: COLORS })).success).toBe(false);
    expect((await deleteCustomTheme("anything")).success).toBe(false);
    expect((await readThemePalette("dracula", false)).success).toBe(false);
    expect(mockWriteJson).not.toHaveBeenCalled();
    expect(mockLock).not.toHaveBeenCalled();
  });

  it("creates a theme under the lock with a slugged id and normalised colours", async () => {
    const result = await saveCustomTheme({ name: "  Late Night Café ", icon: "MoonCloudIcon", colors: COLORS });

    expect(result).toEqual({ success: true, data: { id: "late-night-cafe" } });
    expect(mockLock).toHaveBeenCalledTimes(1);
    expect(written()["custom-themes"]["late-night-cafe"]).toEqual({
      name: "Late Night Café",
      icon: "MoonCloudIcon",
      colors: { "--background": "40 42 54", "--foreground": "248 248 242", "--primary": "189 147 249" },
    });
    expect(mockBroadcast).toHaveBeenCalledWith(expect.objectContaining({ type: "settings", entityId: "custom-themes" }));
    expect(mockBroadcast.mock.calls[0][0]).not.toHaveProperty("recipient");
  });

  it("never reuses a built-in or existing id", async () => {
    mockFs.readFile.mockResolvedValue(config({ dracula: { name: "x", colors: {} }, "dracula-2": { name: "y", colors: {} } }));

    const result = await saveCustomTheme({ name: "Dracula", colors: COLORS });

    expect(result.data?.id).toBe("dracula-3");
    expect(Object.keys(written()["custom-themes"])).toEqual(["dracula", "dracula-2", "dracula-3"]);
  });

  it("keeps the other themes when one is updated", async () => {
    mockFs.readFile.mockResolvedValue(
      config({ mine: { name: "Mine", colors: { "--background": "1 2 3" } }, theirs: { name: "Theirs", colors: {} } }),
    );

    await saveCustomTheme({ id: "mine", name: "Mine v2", colors: COLORS });

    expect(written()["custom-themes"].theirs).toEqual({ name: "Theirs", colors: {} });
    expect(written()["custom-themes"].mine.name).toBe("Mine v2");
  });

  it("refuses to update a theme that is gone", async () => {
    const result = await saveCustomTheme({ id: "ghost", name: "Ghost", colors: COLORS });

    expect(result.success).toBe(false);
    expect(mockWriteJson).not.toHaveBeenCalled();
  });

  it("drops unknown variables and garbage values, and refuses an empty palette", async () => {
    await saveCustomTheme({
      name: "Sneaky",
      icon: "<script>",
      colors: { ...COLORS, "--evil": "1 2 3", "--border": "red; } body { display: none" } as never,
    });

    const saved = written()["custom-themes"].sneaky;
    expect(saved.icon).toBe("PaintBrush04Icon");
    expect(saved.colors).not.toHaveProperty("--evil");
    expect(saved.colors).not.toHaveProperty("--border");

    mockWriteJson.mockClear();
    expect((await saveCustomTheme({ name: "Empty", colors: { "--border": "nope" } as never })).success).toBe(false);
    expect(mockWriteJson).not.toHaveBeenCalled();
  });

  it("does not overwrite a themes.json it cannot read", async () => {
    mockFs.readFile.mockResolvedValue("{ this is not json");

    const saved = await saveCustomTheme({ name: "Mine", colors: COLORS });
    const deleted = await deleteCustomTheme("mine");

    expect(saved.success).toBe(false);
    expect(deleted.success).toBe(false);
    expect(mockWriteJson).not.toHaveBeenCalled();
  });

  it("refuses without writing when themes.json exists but cannot be read", async () => {
    mockFs.readFile.mockRejectedValue(Object.assign(new Error("denied"), { code: "EACCES" }));

    const result = await saveCustomTheme({ name: "Mine", colors: COLORS });

    expect(result).toEqual({ success: false, error: "saveFailed" });
    expect(mockFs.writeFile).not.toHaveBeenCalled();
    expect(mockWriteJson).not.toHaveBeenCalled();
  });

  it("seeds a missing themes.json without replacing one written meanwhile", async () => {
    const missing = Object.assign(new Error("missing"), { code: "ENOENT" });
    mockFs.readFile
      .mockRejectedValueOnce(missing)
      .mockRejectedValueOnce(missing)
      .mockResolvedValue(config({ theirs: { name: "Theirs", colors: {} } }));
    mockFs.writeFile.mockRejectedValue(Object.assign(new Error("exists"), { code: "EEXIST" }));

    const result = await saveCustomTheme({ name: "Mine", colors: COLORS });

    expect(result.success).toBe(true);
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("themes.json"),
      JSON.stringify({ "custom-themes": {} }, null, 2),
      expect.objectContaining({ flag: "wx" }),
    );
    expect(Object.keys(written()["custom-themes"])).toEqual(["theirs", "mine"]);
  });

  it("answers with refusal codes the client can translate", async () => {
    expect(await saveCustomTheme({ id: "ghost", name: "Ghost", colors: COLORS })).toEqual({
      success: false,
      error: "notFound",
    });
    expect(await saveCustomTheme({ name: "  ", colors: COLORS })).toEqual({ success: false, error: "nameRequired" });
  });

  it("does not mistake a theme id for a refusal", async () => {
    const result = await saveCustomTheme({ name: "Invalid", colors: COLORS });

    expect(result).toEqual({ success: true, data: { id: "invalid" } });
  });

  it("deletes only the asked theme", async () => {
    mockFs.readFile.mockResolvedValue(config({ a: { name: "A", colors: {} }, b: { name: "B", colors: {} } }));

    expect((await deleteCustomTheme("a")).success).toBe(true);
    expect(written()).toEqual({ "custom-themes": { b: { name: "B", colors: {} } } });
  });

  it("refuses to delete inherited object keys", async () => {
    expect((await deleteCustomTheme("__proto__")).success).toBe(false);
    expect((await deleteCustomTheme("toString")).success).toBe(false);
    expect(mockWriteJson).not.toHaveBeenCalled();
  });
});
