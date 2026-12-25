import { promises as fs } from "fs";
import path from "path";
import slugify from "slugify";
import { FileRenameMode } from "@/app/_types";
import { Dispositions } from "@/app/_types/enums";

const invalidFilenameChars = /[<>:"/\\|?*\x00-\x1F]/g;
const leadingTrailingJunk = /^[. ]+|[. ]+$/g;
const pathBreakers = /[/\\\x00]/g;
const leadingDots = /^\.+/;
const unquotable = /[^\x20-\x7e]|["\\]/g;

export const dispositionOf = (
  type: Dispositions,
  name: string,
  fallback: string = name.replace(unquotable, "_"),
): string => `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export const sanitizeFilename = (title: string, mode: FileRenameMode = "none"): string => {
  if (!title) return "";

  switch (mode) {
    case "dash-case":
      const transliterated = slugify(title, {
        lower: true,
        strict: false,
        replacement: '-',
        locale: "en",
      });
      return transliterated
        .replace(invalidFilenameChars, "")
        .replace(leadingTrailingJunk, "")
        .trim();

    case "minimal":
      return title
        .replace(invalidFilenameChars, "")
        .replace(leadingTrailingJunk, "")
        .trim();

    case "none":
      return title.replace(pathBreakers, "").replace(leadingDots, "");

    default:
      return title
        .replace(invalidFilenameChars, "")
        .replace(leadingTrailingJunk, "")
        .trim();
  }
};

export const generateUniqueFilename = async (
  directory: string,
  baseTitle: string,
  extension: string = ".md",
  mode: FileRenameMode = "minimal"
): Promise<string> => {
  let sanitizedTitle = sanitizeFilename(baseTitle, mode);

  if (!sanitizedTitle) {
    const uid = `${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    sanitizedTitle = uid;
  }

  let filename = `${sanitizedTitle}${extension}`;
  let counter = 1;

  while (true) {
    const filePath = path.join(directory, filename);
    try {
      await fs.access(filePath);
      filename = `${sanitizedTitle}-${counter}${extension}`;
      counter++;
    } catch {
      break;
    }
  }

  return filename;
};

export const freeFilename = async (
  directory: string,
  id: string,
  extension: string = ".md"
): Promise<string> => {
  for (let counter = 0; ; counter++) {
    const filename = counter ? `${id}-${counter}${extension}` : `${id}${extension}`;
    try {
      await fs.access(path.join(directory, filename));
    } catch {
      return filename;
    }
  }
};
