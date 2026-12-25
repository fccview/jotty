import fs from "fs/promises";
import path from "path";
import { DATA_DIR, NOTIFICATIONS_FILE } from "@/app/_consts/files";
import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { NOTES_FOLDER } from "@/app/_consts/notes";
import { isOwnFolderName } from "@/app/_utils/path-utils";
import { defaultKeyDir } from "../pgp/key-dir";

export type Home = { checklists: string; notes: string };

const _homeIn = (folder: string, username: string): string | null => {
  const root = path.join(DATA_DIR, folder);
  return isOwnFolderName(root, username) ? path.join(root, username) : null;
};

export const homeOf = (username: string): Home | null => {
  const checklists = _homeIn(CHECKLISTS_FOLDER, username);
  const notes = _homeIn(NOTES_FOLDER, username);
  return checklists && notes ? { checklists, notes } : null;
};

const _leadsNowhere = async (link: string): Promise<boolean> => {
  const own = await fs.lstat(link).catch(() => null);
  if (!own?.isSymbolicLink()) return false;

  try {
    await fs.stat(link);
    return false;
  } catch (error) {
    console.warn(`${link} is a link that leads nowhere right now:`, error);
    return true;
  }
};

const _holdsFiles = async (target: string): Promise<boolean> => {
  try {
    if (!(await fs.stat(target)).isDirectory()) return true;

    for (const entry of await fs.readdir(target, { withFileTypes: true })) {
      if (!entry.isDirectory() || (await _holdsFiles(path.join(target, entry.name)))) return true;
    }
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return (await _leadsNowhere(target)) || _leadsNowhere(path.dirname(target));
    }
    console.error(`Could not look inside ${target}:`, error);
    return true;
  }
};

export const hasLeftovers = async (username: string): Promise<boolean> => {
  const home = homeOf(username);
  if (!home) return false;

  const stored = [home.checklists, home.notes, defaultKeyDir(username), NOTIFICATIONS_FILE(username)];
  return (await Promise.all(stored.map(_holdsFiles))).some(Boolean);
};
