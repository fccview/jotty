import path from "path";

import { CHECKLISTS_FOLDER } from "./checklists";
import { NOTES_FOLDER } from "./notes";
import { isSafeUsername } from "@/app/_utils/path-utils";

export const ARCHIVED_DIR_NAME = ".archive";
export const ARCHIVE_PATH = "/archive";
export const TEMPLATES_DIR_NAME = ".templates";
export const COMMENTS_DIR_NAME = ".comments";
export const EXCLUDED_DIRS = ["images", "files", "videos", ".git", COMMENTS_DIR_NAME];
export const HIDDEN_DIRS = [ARCHIVED_DIR_NAME, TEMPLATES_DIR_NAME];
export const RESERVED_DIRS = [...EXCLUDED_DIRS, ...HIDDEN_DIRS];

export const hiddenDirs = (allowArchived = false): string[] =>
  allowArchived ? [TEMPLATES_DIR_NAME] : HIDDEN_DIRS;

export const skippedDirs = (allowArchived = false): string[] => [
  ...EXCLUDED_DIRS,
  ...hiddenDirs(allowArchived),
];

export const MAX_FILE_SIZE = 10 * 1024 * 1024;

export const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

export const ALLOWED_IMAGE_TYPES = Array.from(
  new Set(Object.values(IMAGE_MIME_BY_EXT))
);

export const imageMime = (fileName: string): string | undefined =>
  IMAGE_MIME_BY_EXT[path.extname(fileName).toLowerCase()];

export const ALLOWED_VIDEO_TYPES = [
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/avi",
  "video/mov",
  "video/quicktime",
];

export const USERS_DIR = path.join("data", "users");
export const DATA_DIR = path.join("data");
export const HOWTO_DIR = path.join("howto");

const _homeOf = (folder: string, username: string) => {
  if (username && !isSafeUsername(username)) {
    throw new Error(`Unsafe username: ${username}`);
  }

  return path.join(DATA_DIR, folder, username);
};

export const CHECKLISTS_DIR = (username: string) =>
  _homeOf(CHECKLISTS_FOLDER, username);

export const NOTES_DIR = (username: string) => _homeOf(NOTES_FOLDER, username);

export const USERS_FILE = path.join("data", "users", "users.json");
export const HELD_NAMES_FILE = path.join(USERS_DIR, "held-names.json");
export const BROKEN_FILE_EXT = ".broken";
export const SESSIONS_FILE = path.join(USERS_DIR, "sessions.json");
export const SESSION_DATA_FILE = path.join(USERS_DIR, "session-data.json");
export const MFA_KEY_FILE = path.join(USERS_DIR, ".mfa.key");
export const EXPORT_TEMP_DIR_NAME = "temp_exports";
export const EXPORT_TEMP_DIR = path.join(DATA_DIR, EXPORT_TEMP_DIR_NAME);
export const LOCKS_DIR_NAME = ".locks";
export const ATOMIC_TMP_EXT = ".tmp";

export const SHARING_SCHEMA_VERSION = 2;
export const ATTACHMENTS_SCHEMA_VERSION = 3;
export const DATA_SCHEMA_VERSION = ATTACHMENTS_SCHEMA_VERSION;
export const SCHEMA_VERSION_FILE = path.join(DATA_DIR, ".schema-version");
export const MIGRATION_FORCE_PARAM = "force";
export const MIGRATION_FORCE_VALUE = "1";

export const NOTIFICATIONS_DIR = path.join(DATA_DIR, "notifications");
export const NOTIFICATIONS_FILE = (username: string) =>
  path.join(NOTIFICATIONS_DIR, `${username}.json`);

export const LOGS_DIR = "data/logs";
export const getUserLogsDir = (username: string) =>
  path.join(LOGS_DIR, username);

export const COMMENTS_DIR = (owner: string) =>
  path.join(CHECKLISTS_DIR(owner), COMMENTS_DIR_NAME);
export const COMMENTS_FILE = (owner: string, boardUuid: string) =>
  path.join(COMMENTS_DIR(owner), `${boardUuid}.json`);

export const HOMEPAGE_ITEMS_LIMIT = 12;
export const FILTER_PAGE_SIZE = 20;
