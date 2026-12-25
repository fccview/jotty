import fs from "fs/promises";
import path from "path";
import type { AppSettings } from "@/app/_types";

const _settingsFiles = () =>
  ["data", "config"].map((folder) => path.join(process.cwd(), folder, "settings.json"));

const _settingsIn = async (file: string): Promise<Partial<AppSettings> | null | undefined> => {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(file, "utf-8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("settings are not an object");
    }
    return parsed as Partial<AppSettings>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    console.error("Could not read the settings from", file, error);
    return null;
  }
};

export const storedSettings = async (): Promise<Partial<AppSettings> | null> => {
  for (const file of _settingsFiles()) {
    const settings = await _settingsIn(file);
    if (settings !== undefined) return settings;
  }
  return {};
};
