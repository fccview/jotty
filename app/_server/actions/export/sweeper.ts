import fs from "fs/promises";
import path from "path";
import { EXPORT_TEMP_DIR } from "@/app/_consts/files";
import { isExportName } from "./naming";

export const EXPORT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const _held = (): Set<string> => (globalThis.__jottyHeldExports ??= new Set());

export const holdExport = async <T>(filename: string, task: () => Promise<T>): Promise<T> => {
  _held().add(filename);
  try {
    return await task();
  } finally {
    _held().delete(filename);
  }
};

const _exportNames = async (dir: string): Promise<string[]> => {
  try {
    return (await fs.readdir(dir)).filter(isExportName);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Could not list old exports:", error);
    }
    return [];
  }
};

export const sweepExports = async (): Promise<void> => {
  const dir = path.join(process.cwd(), EXPORT_TEMP_DIR);

  for (const name of await _exportNames(dir)) {
    const file = path.join(dir, name);
    try {
      const stats = await fs.lstat(file);
      const isStale = stats.isFile() && Date.now() - stats.mtimeMs > EXPORT_KEEP_MS;
      if (!isStale || _held().has(name)) continue;
      await fs.unlink(file);
    } catch (error) {
      console.error(`Could not sweep old export ${name}:`, error);
    }
  }
};
