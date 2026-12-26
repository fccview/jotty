"use server";

import path from "path";
import fs from "fs/promises";
import { NOTES_FOLDER, UNCATEGORIZED } from "@/app/_consts/notes";
import { getCurrentUser } from "@/app/_server/actions/users";
import { reachableFile } from "@/app/_server/actions/share/queries";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { USERS_FILE } from "@/app/_consts/files";
import { readJsonFile } from "@/app/_server/actions/file";
import { isOwnFolderName } from "@/app/_utils/path-utils";
import { getTranslations } from "next-intl/server";
import { extractYamlMetadata } from "@/app/_utils/yaml-metadata-utils";
import { isEncrypted } from "@/app/_utils/encryption-utils";
import {
  dropLegacyLock,
  ensureRepo,
  historyEnabled,
  historyLockPath,
  notesRepoDir,
  parseCommit,
  repoGit,
} from "./repo";
import type { HistoryEntry, HistoryResult, HistoryVersion } from "./repo";

export type { HistoryEntry, HistoryVersion };

const _ownerOf = (filePath: string): string =>
  path
    .relative(path.join(process.cwd(), "data", NOTES_FOLDER), filePath)
    .split(path.sep)[0];

const _isSealed = async (filePath: string): Promise<boolean> => {
  try {
    const { metadata, contentWithoutMetadata } = extractYamlMetadata(await fs.readFile(filePath, "utf-8"));
    return metadata.encrypted === true || isEncrypted(contentWithoutMetadata);
  } catch (error) {
    console.error("Could not tell whether a note is encrypted, keeping its history closed:", filePath, error);
    return true;
  }
};

const _readableNote = async (
  noteUuid: string,
  username: string,
  permission: PermissionTypes,
): Promise<string | null> => {
  const filePath = await reachableFile(
    noteUuid,
    ItemTypes.NOTE,
    username,
    permission,
  );
  if (!filePath) return null;

  const owner = _ownerOf(filePath);
  if (owner !== username && (await _isSealed(filePath))) return null;

  return owner;
};

const _ownPages = async (
  noteUuid: string,
  viewer: string,
  owner: string,
  files: string[],
): Promise<string[]> => {
  const { noteFor } = await import("@/app/_server/actions/note/shown");
  const note = await noteFor(noteUuid, viewer);
  const current = note && path.posix.join(note.category || UNCATEGORIZED, `${note.id}.md`);
  const kept = files.filter((file) => file === current);
  return viewer === owner ? [...kept, ...files] : kept;
};

export const getHistory = async (
  noteUuid: string,
  _noteOwner: string,
  page: number = 1,
  pageSize: number = 20
): Promise<HistoryResult<{ entries: HistoryEntry[]; hasMore: boolean }>> => {
  const enabled = await historyEnabled();
  if (!enabled) {
    return { success: false, error: "History is not enabled" };
  }

  const currentUser = await getCurrentUser();
  if (!currentUser) {
    return { success: false, error: "Not authenticated" };
  }

  const username = await _readableNote(
    noteUuid,
    currentUser.username,
    PermissionTypes.READ,
  );

  if (!username) {
    return { success: false, error: "Permission denied" };
  }
  const userDir = notesRepoDir(username);

  try {
    await ensureRepo(username);
    const git = repoGit(userDir);

    const { noteFor } = await import("@/app/_server/actions/note/shown");
    const note = await noteFor(noteUuid, currentUser.username);

    if (!note) {
      return { success: false, error: "Note not found" };
    }

    const filePath = path.posix.join(
      note.category || UNCATEGORIZED,
      `${note.id}.md`
    );

    const skip = (page - 1) * pageSize;
    const rawOutput = await git.raw([
      "log",
      "--follow",
      `--skip=${skip}`,
      `-n`,
      String(pageSize + 1),
      "--format=%H|%aI|%s",
      "--",
      filePath,
    ]);

    const lines = rawOutput
      .trim()
      .split("\n")
      .filter((line) => line.length > 0);
    const parsedEntries = lines.map((line) => {
      const [hash, date, ...messageParts] = line.split("|");
      return {
        hash: hash || "",
        date: date || "",
        message: messageParts.join("|") || "",
      };
    });

    const hasMore = parsedEntries.length > pageSize;
    const entries: HistoryEntry[] = parsedEntries
      .slice(0, pageSize)
      .map((entry) => {
        const parsed = parseCommit(entry.message);
        return {
          commitHash: entry.hash,
          date: entry.date,
          message: entry.message,
          action: parsed.action,
          title: parsed.title,
        };
      });

    return { success: true, data: { entries, hasMore } };
  } catch (error) {
    return { success: false, error: String(error) };
  }
};

export const getVersion = async (
  noteUuid: string,
  _noteOwner: string,
  commitHash: string
): Promise<HistoryResult<HistoryVersion>> => {
  const enabled = await historyEnabled();
  if (!enabled) {
    return { success: false, error: "History is not enabled" };
  }

  const currentUser = await getCurrentUser();
  if (!currentUser) {
    return { success: false, error: "Not authenticated" };
  }

  if (!/^[a-f0-9]{7,40}$/i.test(commitHash)) {
    return { success: false, error: "Invalid commit hash" };
  }

  const username = await _readableNote(
    noteUuid,
    currentUser.username,
    PermissionTypes.READ,
  );

  if (!username) {
    return { success: false, error: "Permission denied" };
  }
  const userDir = notesRepoDir(username);

  try {
    const git = repoGit(userDir);

    const { extractYamlMetadata } = await import(
      "@/app/_utils/yaml-metadata-utils"
    );

    let content: string | null = null;

    const filesInCommit = await git.raw([
      "ls-tree",
      "-r",
      "--name-only",
      "-z",
      commitHash,
    ]);

    const mdFiles = filesInCommit
      .split("\0")
      .filter((f) => f.endsWith(".md"));

    const { isTwin } = await import("@/app/_server/actions/share/sighting");
    const searched = (await isTwin(Modes.NOTES, noteUuid, username))
      ? await _ownPages(noteUuid, currentUser.username, username, mdFiles)
      : mdFiles;

    for (const file of searched) {
      try {
        const fileContent = await git.show([`${commitHash}:${file}`]);
        const { metadata } = extractYamlMetadata(fileContent);
        if (metadata.uuid === noteUuid) {
          content = fileContent;
          break;
        }
      } catch (error) {
        console.warn(`Could not read ${file} at ${commitHash}:`, error);
      }
    }

    if (content === null) {
      const { noteFor } = await import("@/app/_server/actions/note/shown");
      const note = await noteFor(noteUuid, currentUser.username);

      if (note) {
        const currentPath = path.posix.join(
          note.category || UNCATEGORIZED,
          `${note.id}.md`
        );

        try {
          const atPath = await git.show([`${commitHash}:${currentPath}`]);
          const { metadata } = extractYamlMetadata(atPath);
          if (!metadata.uuid) content = atPath;
        } catch (error) {
          console.warn(
            "Note is not at its current path in that commit:",
            error
          );
        }
      }
    }

    if (content === null) {
      return { success: false, error: "Note version not found in commit" };
    }

    const { metadata, contentWithoutMetadata } = extractYamlMetadata(content);

    const log = await git.log({
      from: commitHash,
      to: commitHash,
      maxCount: 1,
      format: {
        date: "%aI",
      },
    });
    const commitDate = log.latest?.date || new Date().toISOString();

    return {
      success: true,
      data: {
        commitHash,
        date: commitDate,
        content: contentWithoutMetadata,
        title: metadata.title || "Untitled",
      },
    };
  } catch (error) {
    return { success: false, error: String(error) };
  }
};

export const restoreNoteVersion = async (
  noteUuid: string,
  _noteOwner: string,
  commitHash: string
): Promise<HistoryResult<void>> => {
  const enabled = await historyEnabled();
  if (!enabled) {
    return { success: false, error: "History is not enabled" };
  }

  const currentUser = await getCurrentUser();
  if (!currentUser) {
    return { success: false, error: "Not authenticated" };
  }

  if (!/^[a-f0-9]{7,40}$/i.test(commitHash)) {
    return { success: false, error: "Invalid commit hash" };
  }

  const owner = await _readableNote(
    noteUuid,
    currentUser.username,
    PermissionTypes.EDIT,
  );

  if (!owner) {
    return { success: false, error: "Permission denied" };
  }

  const versionResult = await getVersion(noteUuid, owner, commitHash);

  if (!versionResult.success || !versionResult.data) {
    return { success: false, error: versionResult.error };
  }

  const { updateNote } = await import("@/app/_server/actions/note");

  const formData = new FormData();
  formData.append("uuid", noteUuid);
  formData.append("title", versionResult.data.title);
  formData.append("content", versionResult.data.content);

  const result = await updateNote(formData);

  if (result.error) {
    return { success: false, error: result.error };
  }

  return { success: true };
};

export const deleteAllRepos = async (): Promise<HistoryResult<void>> => {
  const currentUser = await getCurrentUser();
  if (!currentUser?.isSuperAdmin) {
    return { success: false, error: "Permission denied" };
  }

  try {
    const users = await readJsonFile(USERS_FILE);
    const dataDir = path.join(process.cwd(), "data", NOTES_FOLDER);

    const stranded = users
      .map((user: { username: string }) => user.username)
      .filter((username: string) => !isOwnFolderName(dataDir, username));

    if (stranded.length > 0) {
      console.error(`Refusing to delete note history, these users have no folder of their own: ${stranded.join(", ")}`);
      const t = await getTranslations("errors");
      return { success: false, error: t("historyStranded", { users: stranded.join(", ") }) };
    }

    const stuck: string[] = [];

    for (const user of users) {
      const userDir = path.join(dataDir, user.username);
      const userLockFile = historyLockPath(user.username);

      try {
        await fs.rm(path.join(userDir, ".git"), { recursive: true, force: true });
        await dropLegacyLock(userDir);
        await fs.rm(`${userLockFile}.lock`, { recursive: true, force: true });
        await fs.rm(userLockFile, { force: true });
        await fs.rm(path.join(userDir, ".gitignore"), { force: true });
      } catch (error) {
        console.error(`Could not delete note history for ${user.username}:`, error);
        stuck.push(user.username);
      }
    }

    if (stuck.length > 0) {
      const t = await getTranslations("errors");
      return { success: false, error: t("historyStuck", { users: stuck.join(", ") }) };
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to delete note history:", error);
    return { success: false, error: String(error) };
  }
};
