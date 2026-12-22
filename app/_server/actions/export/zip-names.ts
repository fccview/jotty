import { existsSync } from "fs";
import path from "path";

const BACKSLASH = "\\";
const TAKEN_MARK = "%_";

const _safeSegment = (parent: string, segment: string): string => {
  if (!segment.includes(BACKSLASH)) return segment;

  let safe = segment.replaceAll("%", "%25").replaceAll(BACKSLASH, "%5C");
  while (existsSync(path.join(parent, safe))) safe += TAKEN_MARK;
  return safe;
};

export const zipEntryName = (root: string, entry: string): string => {
  if (!entry.includes(BACKSLASH)) return entry;

  let parent = root;
  return entry
    .split("/")
    .map((segment) => {
      const safe = _safeSegment(parent, segment);
      parent = path.join(parent, segment);
      return safe;
    })
    .join("/");
};
