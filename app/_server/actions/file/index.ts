import { getCurrentUser } from "@/app/_server/actions/users";
import { isSafeUsername } from "@/app/_utils/path-utils";
import {
  DATA_DIR,
  SESSION_DATA_FILE,
  SESSIONS_FILE,
  USERS_DIR,
  USERS_FILE,
} from "@/app/_consts/files";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { Modes } from "@/app/_types/enums";
import { atomicWrite, withCreatedAt } from "@/app/_server/actions/file/atomic";
import { isItemFile } from "@/app/_server/actions/relations/paths";
import { isReadOnlyError } from "@/app/_server/actions/lib/read-only";

export interface OrderData {
  categories?: string[];
  items?: string[];
}

const CORE_FILE_SEEDS: Record<string, string> = {
  [USERS_FILE]: "[]",
  [SESSIONS_FILE]: "{}",
  [SESSION_DATA_FILE]: "{}",
};

export const getEnvOrFile = async (
  envVar: string,
  fileVar: string,
): Promise<string> => {
  const filePath = process.env[fileVar];
  if (filePath) {
    try {
      return (await fs.readFile(filePath, "utf-8")).trim();
    } catch (error) {
      console.error(`Failed to read ${fileVar} from ${filePath}:`, error);
      return "";
    }
  }
  return process.env[envVar] || "";
};

export const ensureCorDirsAndFiles = async (): Promise<{
  success: boolean;
  error?: string;
}> => {
  try {
    await ensureDir(path.join(process.cwd(), USERS_DIR));
    for (const [file, initial] of Object.entries(CORE_FILE_SEEDS)) {
      await ensureFile(path.join(process.cwd(), file), initial);
    }
    return { success: true };
  } catch (error) {
    console.error("Error ensuring core dirs and files:", error);
    return { success: false, error: "Failed to ensure core dirs and files" };
  }
};

export const ensureDir = async (dir: string): Promise<boolean> => {
  try {
    await fs.access(dir);
    return false;
  } catch {
    return (await fs.mkdir(dir, { recursive: true })) !== undefined;
  }
};

export const ensureFile = async (filePath: string, initial = "") => {
  try {
    await fs.access(filePath);
  } catch {
    await fs.writeFile(filePath, initial, "utf-8");
  }
};

export const readJsonFile = async (filePath: string): Promise<any> => {
  try {
    const content = await fs.readFile(
      path.join(process.cwd(), filePath),
      "utf-8",
    );
    return JSON.parse(content) || {};
  } catch (error) {
    return null;
  }
};

export const writeJsonFile = async (
  data: any,
  filePath: string,
): Promise<void> => {
  const finalPath = path.join(process.cwd(), filePath);
  const tmpPath = `${finalPath}.${randomUUID()}.tmp`;

  try {
    await fs.mkdir(path.dirname(finalPath), { recursive: true });
    await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), "utf-8");
    await fs.rename(tmpPath, finalPath);
  } catch (error) {
    console.error("Error writing data:", error);
    try { await fs.unlink(tmpPath); } catch {}
    throw error;
  }
};

export const readFile = async (filePath: string): Promise<string> => {
  try {
    const content = await fs.readFile(
      path.join(process.cwd(), filePath),
      "utf-8",
    );
    return content || "";
  } catch (error) {
    return "";
  }
};

const getCwd = (): Promise<string> => Promise.resolve(process.cwd());

const KNOWN_MODES = new Set<string>(Object.values(Modes));

export const getUserModeDir = async (
  mode: Modes,
  username?: string,
): Promise<string> => {
  if (!KNOWN_MODES.has(mode)) throw new Error(`Unknown mode: ${mode}`);

  const base = await getCwd();
  const owner = username || (await getCurrentUser())?.username;

  if (!owner) throw new Error("Not authenticated");
  if (!isSafeUsername(owner)) throw new Error(`Unsafe username: ${owner}`);

  return path.join(base, DATA_DIR, mode, owner);
};

export const serverReadFile = async (
  filePath: string,
  customReturn?: any,
): Promise<string> => {
  try {
    return (await fs.readFile(filePath, "utf-8")) || "";
  } catch (error) {
    return customReturn || "";
  }
};

export const serverReadExisting = async (filePath: string): Promise<string | null> => {
  try {
    return await fs.readFile(filePath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
      console.error("Could not read item file:", filePath, error);
    }
    return null;
  }
};

const _tracking = () => import("@/app/_server/actions/relations/tracking");

export const serverWriteFile = async (filePath: string, content: string) => {
  await ensureDir(path.dirname(filePath));

  if (!isItemFile(filePath)) {
    await atomicWrite(filePath, content);
    return;
  }

  const stamped = await withCreatedAt(filePath, content);
  await atomicWrite(filePath, stamped);
  await (await _tracking()).trackItemWrite(filePath, stamped);
};

export const serverRenamePath = async (from: string, to: string) => {
  await ensureDir(path.dirname(to));
  await fs.rename(from, to);
  await (await _tracking()).trackMove(from, to);
};

export const serverDeleteFile = async (filePath: string) => {
  try {
    await fs.unlink(filePath);
    await (await _tracking()).trackItemDelete(filePath);
  } catch (error) {
    if (isReadOnlyError(error)) throw error;

    const { logAudit } = await import("@/app/_server/actions/log");
    await logAudit({
      level: "DEBUG",
      action: "file_delete",
      category: "file",
      success: false,
      errorMessage: "File delete failed (may not exist)",
      metadata: { filePath },
    });
  }
};

export const serverReadDir = async (dirPath: string) => {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    return [];
  }
};

export const listMdFilesUnderPath = async (
  baseDir: string,
  relativePrefix: string,
): Promise<string[]> => {
  const out: string[] = [];
  const dirPath = path.join(baseDir, relativePrefix);
  let entries: { name: string; isFile: () => boolean; isDirectory: () => boolean }[];
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    const rel = relativePrefix ? `${relativePrefix}/${e.name}` : e.name;
    if (e.isFile() && e.name.endsWith(".md")) {
      out.push(rel);
    } else if (e.isDirectory() && !e.name.startsWith(".")) {
      out.push(...(await listMdFilesUnderPath(baseDir, rel)));
    }
  }
  return out;
};

export const serverDeleteDir = async (dirPath: string) => {
  try {
    await fs.rm(dirPath, { recursive: true });
    await (await _tracking()).trackTreeDelete(dirPath);
  } catch (error) {
    if (isReadOnlyError(error)) throw error;

    const { logAudit } = await import("@/app/_server/actions/log");
    await logAudit({
      level: "DEBUG",
      action: "dir_delete",
      category: "file",
      success: false,
      errorMessage: "Directory delete failed (may not exist)",
      metadata: { filePath: dirPath },
    });
  }
};

export const readOrderFile = async (
  dirPath: string,
): Promise<OrderData | null> => {
  const { readCatOrder } = await import("@/app/_server/actions/share/category-info");
  return readCatOrder(dirPath);
};

export const writeOrderFile = async (
  dirPath: string,
  data: OrderData,
): Promise<{ success: boolean }> => {
  const { writeCatOrder } = await import("@/app/_server/actions/share/category-info");
  return { success: await writeCatOrder(dirPath, data) };
};

const STAT_BATCH_SIZE = 4000;

export interface FileStatsEntry {
  birthtime: Date;
  mtime: Date;
  size?: number;
  ctime?: Date;
}

export const getAllFileStats = async (
  dir: string,
): Promise<Map<string, FileStatsEntry>> => {
  const result = new Map<string, FileStatsEntry>();
  try {
    const { spawn } = await import("child_process");
    const paths = await new Promise<string[]>((resolve, reject) => {
      const child = spawn("find", [dir, "-name", "*.md", "-type", "f"], {
        stdio: ["ignore", "pipe", "ignore"],
      });
      const chunks: Buffer[] = [];
      child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0 && code !== null) {
          resolve([]);
          return;
        }
        const lines = Buffer.concat(chunks)
          .toString("utf-8")
          .trim()
          .split("\n")
          .filter(Boolean);
        resolve(lines);
      });
    });

    for (let i = 0; i < paths.length; i += STAT_BATCH_SIZE) {
      const batch = paths.slice(i, i + STAT_BATCH_SIZE);
      const entries = await Promise.all(
        batch.map(
          async (
            filePath,
          ): Promise<{ filePath: string; entry: FileStatsEntry } | null> => {
            try {
              const s = await fs.stat(filePath);
              const birthtime =
                s.birthtime.getTime() === 0 ? s.mtime : s.birthtime;
              return {
                filePath,
                entry: { birthtime, mtime: s.mtime, size: s.size, ctime: s.ctime },
              };
            } catch {
              return null;
            }
          },
        ),
      );
      for (const e of entries) {
        if (e) result.set(e.filePath, e.entry);
      }
    }
  } catch {
    return result;
  }
  return result;
};
