import fs from "fs/promises";
import { getDailyLogPath, getDateRange } from "@/app/_server/actions/log";
import { readJsonFile } from "@/app/_server/actions/file";
import { USERS_FILE } from "@/app/_consts/files";
import {
  DAY_MS,
  LOG_READ_BATCH_DAYS,
  LOG_WINDOW_DAYS,
  VEILED_KEYS,
} from "@/app/_consts/logs";
import { AuditCategory, AuditLogEntry, AuditLogLevel, SanitisedUser, User } from "@/app/_types";
import { ItemTypes } from "@/app/_types/enums";
import { adminPeek } from "./admin-peek";

export interface LogWindow {
  startDate?: string;
  endDate?: string;
}

export interface LogSieve {
  action?: string;
  category?: AuditCategory;
  level?: AuditLogLevel;
  success?: boolean;
}

const _readDay = async (username: string, date: Date): Promise<AuditLogEntry[]> => {
  const logPath = await getDailyLogPath(username, date);
  try {
    return JSON.parse(await fs.readFile(logPath, "utf-8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`Unreadable audit log ${logPath}:`, error);
    }
    return [];
  }
};

export const everyUsername = async (): Promise<string[]> => {
  const users: User[] | null = await readJsonFile(USERS_FILE);
  return (users ?? []).map((user) => user.username);
};

export const digUpLogs = async (
  usernames: string[],
  { startDate, endDate }: LogWindow = {},
): Promise<AuditLogEntry[]> => {
  const end = endDate ? new Date(endDate) : new Date();
  const start = startDate ? new Date(startDate) : new Date(end.getTime() - LOG_WINDOW_DAYS * DAY_MS);
  const dates = await getDateRange(start, end);

  const logs: AuditLogEntry[] = [];
  for (const username of usernames) {
    for (let at = 0; at < dates.length; at += LOG_READ_BATCH_DAYS) {
      const batch = dates.slice(at, at + LOG_READ_BATCH_DAYS);
      const days = await Promise.all(batch.map((date) => _readDay(username, date)));
      logs.push(...days.flat());
    }
  }
  return logs;
};

const CONTENT_TYPES: unknown[] = [undefined, null, ItemTypes.NOTE, ItemTypes.CHECKLIST];
const NAMING_KEYS = new Set([
  "category",
  "categoryName",
  "parentCategory",
  "categoryPath",
  "oldPath",
  "newPath",
  "newName",
  "oldParent",
  "newParent",
  "activeName",
  "filePath",
  "detachedFrom",
  "inheritedFrom",
  "activeCategoryPath",
  "activeParentPath",
  "destParentPath",
  "title",
  "id",
]);

const _isNaming = (key: string, asked: unknown) =>
  key === VEILED_KEYS || NAMING_KEYS.has(key) || (Array.isArray(asked) && asked.includes(key));

const HAS_A_PATH = /[\\/]/;

const _withoutPaths = ({ errorMessage, ...log }: AuditLogEntry): AuditLogEntry =>
  HAS_A_PATH.test(errorMessage ?? "") ? log : { ...log, errorMessage };

const _veil = (log: AuditLogEntry): AuditLogEntry => {
  const { resourceTitle, metadata, ...rest } = _withoutPaths(log);
  const veiled = CONTENT_TYPES.includes(log.resourceType) ? rest : { ...rest, resourceTitle };
  if (!metadata) return veiled;

  return {
    ...veiled,
    metadata: Object.fromEntries(
      Object.entries(metadata).filter(([key]) => !_isNaming(key, metadata[VEILED_KEYS])),
    ),
  };
};

export const veilTitles = async (
  logs: AuditLogEntry[],
  viewer: SanitisedUser,
): Promise<AuditLogEntry[]> => {
  if (!viewer.isAdmin || (await adminPeek(viewer))) return logs;

  return logs.map((log) => (log.username === viewer.username ? log : _veil(log)));
};

export const newestFirst = (logs: AuditLogEntry[]) =>
  [...logs].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

export const sieveLogs = (logs: AuditLogEntry[], sieve: LogSieve) =>
  newestFirst(
    logs.filter(
      (log) =>
        (!sieve.action || log.action === sieve.action) &&
        (!sieve.category || log.category === sieve.category) &&
        (!sieve.level || log.level === sieve.level) &&
        (sieve.success === undefined || log.success === sieve.success),
    ),
  );
