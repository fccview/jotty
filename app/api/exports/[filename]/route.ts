import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { EXPORT_TEMP_DIR } from "@/app/_consts/files";
import { resolvePath } from "@/app/_utils/path-utils";
import { dispositionOf } from "@/app/_utils/filename-utils";
import { Dispositions } from "@/app/_types/enums";
import { ApiCaller, seesAllContent } from "@/app/_utils/api-utils";
import { defineRoute } from "@/app/_server/api/define-route";
import { ApiTag, HttpMethod, MediaType, RouteAuth } from "@/app/_server/api/contract";
import { ERRORS } from "@/app/_schemas/api/common";
import { exportFileParams, zipFileSchema } from "@/app/_schemas/api/exports";
import { getCurrentUser } from "@/app/_server/actions/users";
import {
  EXPORT_TOKEN_BYTES,
  SESSION_ONLY_EXPORT_PREFIXES,
} from "@/app/_server/actions/export/naming";
import { holdExport } from "@/app/_server/actions/export/sweeper";
import { exists } from "@/app/_server/actions/attachments/store";

export const dynamic = "force-dynamic";

const OWN_EXPORT_SUFFIX = new RegExp(`^_content_\\d+_[a-f0-9]{${EXPORT_TOKEN_BYTES * 2}}\\.zip$`);
const NOT_FOUND = "File not found or error during download.";

const ownsExport = (username: string, filename: string): boolean =>
  filename.startsWith(username) &&
  OWN_EXPORT_SUFFIX.test(filename.slice(username.length));

const holdsCredentials = (filename: string): boolean =>
  SESSION_ONLY_EXPORT_PREFIXES.some((prefix) => filename.normalize("NFKC").toLowerCase().startsWith(prefix));

const inBrowser = async (caller: ApiCaller): Promise<boolean> =>
  (await getCurrentUser())?.username === caller.username;

const mayDownload = async (caller: ApiCaller, filename: string): Promise<boolean> => {
  if (holdsCredentials(filename)) {
    return (await seesAllContent(caller)) && (await inBrowser(caller));
  }

  return ownsExport(caller.username, filename) || (await seesAllContent(caller));
};

const _zipReply = (contents: Buffer, name: string) =>
  new NextResponse(new Blob([new Uint8Array(contents)]), {
    headers: {
      "Content-Type": MediaType.ZIP,
      "Content-Disposition": dispositionOf(Dispositions.ATTACHMENT, name),
    },
  });

const _findExport = async (baseDir: string, filename: string): Promise<string | null> => {
  const asSent = resolvePath(baseDir, encodeURIComponent(filename));
  try {
    if (asSent.ok && (await exists(asSent.absolutePath))) return asSent.absolutePath;
  } catch (error) {
    console.error("Error looking for exported file:", error);
  }

  const decoded = resolvePath(baseDir, filename);
  return decoded.ok ? decoded.absolutePath : null;
};

const _notFound = () => new NextResponse(NOT_FOUND, { status: 404 });

const _tidyTempDir = async (baseDir: string) => {
  try {
    if ((await fs.readdir(baseDir)).length === 0) await fs.rmdir(baseDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      console.log("Temporary export directory already removed or empty.");
    } else {
      console.error("Error cleaning up temp export directory:", error);
    }
  }
};

export const GET = defineRoute(
  {
    id: "downloadExport",
    method: HttpMethod.GET,
    path: "/exports/{filename}",
    tag: ApiTag.EXPORTS,
    summary: "Download an export",
    description: "Sends the zip once and deletes it. A zip nobody downloads is deleted after 7 days. You can download your own user export. Admins with content access can download any, except all_users_data and whole_data_folder, which hold every user's credentials and only download in a logged-in browser. Also accepts the browser session cookie.",
    params: exportFileParams,
    responses: {
      200: { description: "The zip", schema: zipFileSchema, mediaType: MediaType.ZIP },
      401: ERRORS[401],
      404: { description: "No such export, or not yours to download (plain text body)" },
    },
    auth: RouteAuth.SESSION_OR_KEY,
  },
  async ({ user: caller, params: { filename } }) => {
    const baseDir = path.resolve(process.cwd(), EXPORT_TEMP_DIR);
    const found = await _findExport(baseDir, filename);
    if (!found) return _notFound();

    const exportFile = path.relative(baseDir, found);

    if (!(await mayDownload(caller, exportFile))) {
      console.warn(`Export download refused for ${caller.username}: ${exportFile}`);
      return _notFound();
    }

    try {
      const reply = await holdExport(path.basename(exportFile), async () => {
        const built = _zipReply(await fs.readFile(found), exportFile);
        await fs.unlink(found);
        return built;
      });
      await _tidyTempDir(baseDir);

      return reply;
    } catch (error) {
      console.error("Error serving exported file:", error);
      return _notFound();
    }
  },
);
