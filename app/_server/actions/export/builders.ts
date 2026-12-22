import archiver from "archiver";
import * as fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { ExportResult, ExportProgress } from "@/app/_types";
import {
  DATA_DIR,
  USERS_FILE,
  EXPORT_TEMP_DIR,
  EXPORT_TEMP_DIR_NAME,
  LOCKS_DIR_NAME,
  ATOMIC_TMP_EXT,
} from "@/app/_consts/files";
import { RELATIONS_DB_NAME, relationsNodeDb, SQLITE_SIDECARS } from "@/app/_consts/relations";
import { LINK_PROBE_PREFIX } from "@/app/_consts/attachment-migration";
import { relationsFile } from "@/app/_server/actions/relations/store";
import { getAllLists } from "@/app/_server/actions/checklist/queries";
import { getAllNotes } from "@/app/_server/actions/note/queries";
import { readJsonFile, ensureDir } from "@/app/_server/actions/file";
import { User } from "@/app/_types";
import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { NOTES_FOLDER } from "@/app/_consts/notes";
import { exportName, exportableUser } from "./naming";
import { holdExport } from "./sweeper";
import { zipEntryName } from "./zip-names";
import { ATTACHMENTS_FOLDER } from "@/app/_consts/attachments";
import { exists, folderOf } from "@/app/_server/actions/attachments/store";

let exportProgress: ExportProgress = {
  progress: 0,
  message: "Starting export...",
};

const updateProgress = (progress: number, message: string) => {
  exportProgress = { progress, message };
};

export const readExportProgress = (): ExportProgress => exportProgress;

type ZipGlob = NonNullable<Parameters<archiver.Archiver["glob"]>[1]>;

const TRANSIENT_FILES = [
  `**/.*${ATOMIC_TMP_EXT}`,
  `**/${LINK_PROBE_PREFIX}*`,
  "**/.git/**/*.lock",
];

const _relationsDbs = (sourceDir: string) => {
  const live = path.relative(sourceDir, relationsFile());
  const inside = !live.startsWith("..") && !path.isAbsolute(live);
  const names = [RELATIONS_DB_NAME, relationsNodeDb("*")];
  if (inside) names.push(live.split(path.sep).join("/"));
  return names.flatMap((name) => SQLITE_SIDECARS.map((suffix) => `${name}${suffix}`));
};

const _wholeDataGlob = (sourceDir: string): ZipGlob => ({
  dot: true,
  skip: [EXPORT_TEMP_DIR_NAME, LOCKS_DIR_NAME],
  ignore: [...TRANSIENT_FILES, ..._relationsDbs(sourceDir)],
});

const _copyAttachments = async (tempDir: string, uuids: (string | undefined)[]) => {
  for (const uuid of uuids) {
    const folder = uuid ? folderOf(uuid) : null;
    if (!folder || !(await exists(folder))) continue;
    await fsp.cp(folder, path.join(tempDir, ATTACHMENTS_FOLDER, uuid!), { recursive: true });
  }
};

interface EntryQueue {
  _append: (filePath: string, data: archiver.EntryData) => void;
}

const _keepNamesInside = (archive: archiver.Archiver, sourceDir: string) => {
  const queue = archive as unknown as EntryQueue;
  const append = queue._append.bind(archive);
  queue._append = (filePath, data) =>
    append(filePath, { ...data, name: zipEntryName(sourceDir, data.name) });
};

const _zip = async (
  sourceDir: string,
  outPath: string,
  updateProgress: (progress: number, message: string) => void,
  glob?: ZipGlob,
): Promise<void> => {
  await ensureDir(path.dirname(outPath));
  const archive = archiver("zip", { zlib: { level: 9 } });
  _keepNamesInside(archive, sourceDir);
  const stream = fs.createWriteStream(outPath);

  return new Promise((resolve, reject) => {
    let failure: Error | null = null;

    stream.on("close", () => {
      const failed = failure;
      if (!failed) return resolve();
      fsp
        .rm(outPath, { force: true })
        .catch((error) => console.error(`Could not remove partial export ${outPath}:`, error))
        .finally(() => reject(failed));
    });

    const fail = (err: Error) => {
      if (failure) return;
      console.error("Archiver error:", err);
      failure = err;
      archive.abort();
      stream.destroy();
    };

    archive.on("error", fail);
    stream.on("error", fail);

    archive.pipe(stream);

    let totalBytes = 0;

    archive.on("progress", (progress: archiver.ProgressData) => {
      totalBytes = progress.entries.total;
      const transferredBytes = progress.entries.processed;
      const currentProgress =
        totalBytes > 0 ? Math.round((transferredBytes / totalBytes) * 100) : 0;
      updateProgress(
        currentProgress,
        `Zipping files: ${transferredBytes}/${totalBytes} bytes`,
      );
    });

    if (glob) {
      archive.glob("**/*", { ...glob, cwd: sourceDir });
    } else {
      archive.directory(sourceDir, false);
    }

    archive.finalize();
  });
};

const zipDirectory = (...args: Parameters<typeof _zip>): Promise<void> =>
  holdExport(path.basename(args[1]), () => _zip(...args));

export const buildAllContent = async (): Promise<ExportResult> => {
  updateProgress(0, "Preparing all checklists and notes for export...");
  try {
    const tempExportPath = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      exportName("all_checklists_notes"),
    );
    const tempContentDir = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      `content_${Date.now()}`,
    );
    await ensureDir(tempContentDir);

    const allListsResult = await getAllLists();
    const allNotesResult = await getAllNotes();

    if (!allListsResult.success || !allNotesResult.success) {
      throw new Error("Failed to retrieve checklists or notes.");
    }

    for (const list of allListsResult.data!) {
      const userDir = path.join(
        tempContentDir,
        CHECKLISTS_FOLDER,
        list.owner || "unknown_user",
        list.category || "Uncategorized",
      );
      await ensureDir(userDir);
      await fsp.writeFile(
        path.join(userDir, `${list.id}.json`),
        JSON.stringify(list, null, 2),
        "utf-8",
      );
    }

    for (const note of allNotesResult.data!) {
      const userDir = path.join(
        tempContentDir,
        NOTES_FOLDER,
        note.owner || "unknown_user",
        note.category || "Uncategorized",
      );
      await ensureDir(userDir);
      await fsp.writeFile(
        path.join(userDir, `${note.id}.json`),
        JSON.stringify(note, null, 2),
        "utf-8",
      );
    }

    await _copyAttachments(tempContentDir, [
      ...allListsResult.data!.map((list) => list.uuid),
      ...allNotesResult.data!.map((note) => note.uuid),
    ]);

    updateProgress(50, "Compressing all checklists and notes...");
    await zipDirectory(tempContentDir, tempExportPath, updateProgress);
    await fsp.rm(tempContentDir, { recursive: true, force: true });

    updateProgress(100, "Export completed.");
    return {
      success: true,
      downloadUrl: `/api/exports/${path.basename(tempExportPath)}`,
    };
  } catch (error: any) {
    console.error("Error exporting all checklists and notes:", error);
    updateProgress(100, "Export failed.");
    return {
      success: false,
      error: error.message || "Failed to export all checklists and notes.",
    };
  }
};

export const buildUserContent = async (
  username: string,
): Promise<ExportResult> => {
  if (!(await exportableUser(username))) {
    return { success: false, error: "User not found" };
  }

  updateProgress(
    0,
    `Preparing ${username}'s checklists and notes for export...`,
  );
  try {
    const tempExportPath = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      exportName(`${username}_content`),
    );
    const tempUserContentDir = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      `user_content_${username}_${Date.now()}`,
    );
    await ensureDir(tempUserContentDir);

    const allListsResult = await getAllLists();
    const allNotesResult = await getAllNotes();

    if (!allListsResult.success || !allNotesResult.success) {
      throw new Error("Failed to retrieve checklists or notes.");
    }

    const userLists = allListsResult.data!.filter(
      (list) => list.owner === username,
    );
    const userNotes = allNotesResult.data!.filter(
      (note) => note.owner === username,
    );

    for (const list of userLists) {
      const userDir = path.join(
        tempUserContentDir,
        CHECKLISTS_FOLDER,
        list.category || "Uncategorized",
      );
      await ensureDir(userDir);
      await fsp.writeFile(
        path.join(userDir, `${list.id}.json`),
        JSON.stringify(list, null, 2),
        "utf-8",
      );
    }

    for (const note of userNotes) {
      const userDir = path.join(
        tempUserContentDir,
        NOTES_FOLDER,
        note.category || "Uncategorized",
      );
      await ensureDir(userDir);
      await fsp.writeFile(
        path.join(userDir, `${note.id}.json`),
        JSON.stringify(note, null, 2),
        "utf-8",
      );
    }

    await _copyAttachments(tempUserContentDir, [
      ...userLists.map((list) => list.uuid),
      ...userNotes.map((note) => note.uuid),
    ]);

    updateProgress(50, `Compressing ${username}'s checklists and notes...`);
    await zipDirectory(tempUserContentDir, tempExportPath, updateProgress);
    await fsp.rm(tempUserContentDir, { recursive: true, force: true });

    updateProgress(100, "Export completed.");
    return {
      success: true,
      downloadUrl: `/api/exports/${path.basename(tempExportPath)}`,
    };
  } catch (error: any) {
    console.error(`Error exporting ${username}'s checklists and notes:`, error);
    updateProgress(100, "Export failed.");
    return {
      success: false,
      error:
        error.message || `Failed to export ${username}'s checklists and notes.`,
    };
  }
};

export const buildAllUsers = async (): Promise<ExportResult> => {
  updateProgress(0, "Preparing all user data for export...");
  try {
    const tempExportPath = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      exportName("all_users_data"),
    );
    const tempUserDir = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      `users_data_${Date.now()}`,
    );
    await ensureDir(tempUserDir);

    const users: User[] = await readJsonFile(USERS_FILE);
    await fsp.writeFile(
      path.join(tempUserDir, "users.json"),
      JSON.stringify(users, null, 2),
      "utf-8",
    );

    updateProgress(50, "Compressing all user data...");
    await zipDirectory(tempUserDir, tempExportPath, updateProgress);
    await fsp.rm(tempUserDir, { recursive: true, force: true });

    updateProgress(100, "Export completed.");
    return {
      success: true,
      downloadUrl: `/api/exports/${path.basename(tempExportPath)}`,
    };
  } catch (error: any) {
    console.error("Error exporting all user data:", error);
    updateProgress(100, "Export failed.");
    return {
      success: false,
      error: error.message || "Failed to export all user data.",
    };
  }
};

export const buildWholeData = async (): Promise<ExportResult> => {
  updateProgress(0, "Preparing the whole data folder for export...");
  try {
    const dataFolderPath = path.join(process.cwd(), DATA_DIR);
    const tempExportPath = path.join(
      process.cwd(),
      EXPORT_TEMP_DIR,
      exportName("whole_data_folder"),
    );

    await ensureDir(path.join(process.cwd(), EXPORT_TEMP_DIR));

    updateProgress(50, "Compressing the whole data folder...");
    await zipDirectory(
      dataFolderPath,
      tempExportPath,
      updateProgress,
      _wholeDataGlob(dataFolderPath),
    );

    updateProgress(100, "Export completed.");
    return {
      success: true,
      downloadUrl: `/api/exports/${path.basename(tempExportPath)}`,
    };
  } catch (error: any) {
    console.error("Error exporting whole data folder:", error);
    console.error(error.stack);
    updateProgress(100, "Export failed.");
    return {
      success: false,
      error: error.message || "Failed to export whole data folder.",
    };
  }
};
