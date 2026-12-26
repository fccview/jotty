import path from "path";
import { DATA_DIR } from "@/app/_consts/files";
import type { FileItem } from "@/app/_types";
import { isUuid } from "@/app/_consts/identity";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { grepFindFileByUuid } from "@/app/_utils/grep-utils";
import { PUBLIC_USER } from "@/app/_consts/sharing";
import { appOrigins } from "@/app/_server/actions/relations/paths";
import { twinsOf } from "@/app/_server/actions/share/sighting";
import { serverReadExisting } from "@/app/_server/actions/file";
import { scanAttachments } from "@/app/_utils/legacy-refs";
import { canReachFile } from "@/app/_server/actions/share/access";
import { canReach, isPublicItem } from "@/app/_server/actions/share/queries";
import { canAccessAllContent } from "@/app/_server/actions/users";
import { listFolder } from "./store";

export interface AttachedItem {
  uuid: string;
  type: ItemTypes;
  mode: Modes;
  filePath: string;
  owner: string;
}

const SEARCHED: [Modes, ItemTypes][] = [
  [Modes.NOTES, ItemTypes.NOTE],
  [Modes.CHECKLISTS, ItemTypes.CHECKLIST],
];

export const locateItem = async (itemUuid: string): Promise<AttachedItem | null> => {
  if (!isUuid(itemUuid)) return null;
  const uuid = itemUuid.toLowerCase();

  for (const [mode, type] of SEARCHED) {
    const root = path.join(process.cwd(), DATA_DIR, mode);
    const found = await grepFindFileByUuid(root, uuid);
    if (!found) continue;

    const owner = path.relative(root, found.filePath).split(path.sep)[0];
    return { uuid, type, mode, filePath: found.filePath, owner };
  }

  return null;
};

const _holdsKeeper = async (
  item: AttachedItem,
  username: string,
  wanted: PermissionTypes,
): Promise<boolean> =>
  (await canReach(item.uuid, item.type, username, wanted)) &&
  ((await canReachFile(item.mode, item.filePath, username, wanted)) || canAccessAllContent());

const _namesIn = async (item: AttachedItem, filePath: string): Promise<string[]> => {
  const text = (await serverReadExisting(filePath)) || "";
  return scanAttachments(text, appOrigins())
    .filter((ref) => ref.item === item.uuid)
    .map((ref) => ref.name);
};

export const namesFor = async (
  item: AttachedItem,
  viewer: string | null,
): Promise<Set<string> | null | undefined> => {
  if (viewer === item.owner) return undefined;
  const twins = await twinsOf(item.mode, item.uuid);
  if (!twins.length || (viewer && (await canAccessAllContent()))) return undefined;

  const readable: string[] = [];
  for (const { filePath } of twins) {
    const open =
      (viewer && (await canReachFile(item.mode, filePath, viewer, PermissionTypes.READ))) ||
      (await canReachFile(item.mode, filePath, PUBLIC_USER, PermissionTypes.READ));
    if (open) readable.push(filePath);
  }
  if (!readable.length) return null;

  return new Set((await Promise.all(readable.map((filePath) => _namesIn(item, filePath)))).flat());
};

export const mayView = async (
  item: AttachedItem,
  viewer: string | null,
  name?: string,
): Promise<boolean> => {
  const names = await namesFor(item, viewer);
  if (names !== undefined) return names !== null && (name === undefined || names.has(name));

  if (viewer && (await _holdsKeeper(item, viewer, PermissionTypes.READ))) {
    return true;
  }
  return (
    (await isPublicItem(item.uuid, item.type)) &&
    canReachFile(item.mode, item.filePath, PUBLIC_USER, PermissionTypes.READ)
  );
};

export const filesFor = async (item: AttachedItem, viewer: string | null): Promise<FileItem[]> => {
  const names = await namesFor(item, viewer);
  const files = await listFolder(item.uuid);
  return names === undefined ? files : files.filter((file) => names?.has(file.name));
};

export const mayDo = async (
  item: AttachedItem,
  username: string,
  wanted: PermissionTypes,
): Promise<boolean> => {
  if (wanted === PermissionTypes.READ) return mayView(item, username);
  if (wanted === PermissionTypes.DELETE && item.owner !== username) {
    if ((await twinsOf(item.mode, item.uuid)).length) return false;
  }
  return _holdsKeeper(item, username, wanted);
};
