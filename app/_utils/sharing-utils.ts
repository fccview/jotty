import { ItemTypes, Modes, PermissionTypes, SharePerms } from "../_types/enums";
import { ItemType, SharingPermissions } from "../_types/core";
import {
  SHARED_WITH_NONE,
  SHARE_CODE_SEPARATOR,
  SHARE_ENTRY_SEPARATOR,
  PUBLIC_USER,
} from "../_consts/sharing";
import { sharedWithSchema } from "../_schemas/sharing-schemas";

const CODE_TO_PERMS: Record<SharePerms, SharingPermissions> = {
  [SharePerms.READ]: { canRead: true, canEdit: false, canDelete: false },
  [SharePerms.WRITE]: { canRead: true, canEdit: true, canDelete: false },
  [SharePerms.DELETE]: { canRead: true, canEdit: true, canDelete: true },
};

export const foldName = (username: string): string => username.toLowerCase();

export const sameName = (left: string, right: string): boolean =>
  foldName(left) === foldName(right);

export const permsFromCode = (code: string): SharingPermissions | null =>
  CODE_TO_PERMS[code as SharePerms] || null;

export const granted = (
  perms: SharingPermissions | undefined,
  permission: PermissionTypes,
): boolean => {
  if (!perms) return false;

  if (permission === PermissionTypes.CREATE && perms.canCreate === undefined) {
    return perms.canEdit === true;
  }

  return perms[permission] === true;
};

export const canFill = (category: {
  sharedFrom?: string;
  isLoose?: boolean;
  permissions?: SharingPermissions;
}): boolean =>
  !category.isLoose &&
  (!category.sharedFrom ||
    granted(category.permissions, PermissionTypes.CREATE));

export const codeFromPerms = (perms: SharingPermissions): SharePerms => {
  if (perms.canDelete) return SharePerms.DELETE;
  if (perms.canEdit) return SharePerms.WRITE;
  return SharePerms.READ;
};

export const storableOnItem = (perms: SharingPermissions): boolean => {
  const stored = CODE_TO_PERMS[codeFromPerms(perms)];

  return (
    stored.canRead === (perms.canRead === true) &&
    stored.canEdit === (perms.canEdit === true) &&
    stored.canDelete === (perms.canDelete === true)
  );
};

export const nextItemPerms = (
  current: SharingPermissions,
  key: keyof SharingPermissions,
  value: boolean,
): SharingPermissions => {
  const next = { ...current, [key]: value, canRead: true };

  if (key === "canDelete" && value) next.canEdit = true;
  if (key === "canEdit" && !value) next.canDelete = false;

  return next;
};

export interface ParsedSharedWith {
  optedOut: boolean;
  users: Record<string, SharingPermissions>;
}

export const parseSharedWith = (value: unknown): ParsedSharedWith | null => {
  if (value === undefined || value === null) return null;

  const parsed = sharedWithSchema.safeParse(value);
  if (!parsed.success) return null;

  const entries = Array.isArray(parsed.data)
    ? parsed.data
    : parsed.data.split(SHARE_ENTRY_SEPARATOR);

  if (
    entries.length === 0 ||
    (entries.length === 1 && entries[0].trim() === SHARED_WITH_NONE)
  ) {
    return { optedOut: true, users: Object.create(null) };
  }

  const users: Record<string, SharingPermissions> = Object.create(null);

  entries.forEach((entry) => {
    const parts = String(entry).split(SHARE_CODE_SEPARATOR);
    if (parts.length > 2) return;
    const [username, code] = parts;
    const perms = permsFromCode(code || SharePerms.READ);
    if (username && perms) {
      users[username.trim()] = perms;
    }
  });

  return { optedOut: false, users };
};

export const toSharedWith = (
  users: Record<string, SharingPermissions>,
): string => {
  const entries = Object.entries(users).map(
    ([username, perms]) =>
      `${username}${SHARE_CODE_SEPARATOR}${codeFromPerms(perms)}`,
  );

  return entries.length > 0 ? entries.join(", ") : SHARED_WITH_NONE;
};

export const isPublicUser = (username: string): boolean =>
  username === PUBLIC_USER;

export const breaksSharedWith = (username: string): boolean =>
  username !== username.trim() ||
  username.includes(SHARE_CODE_SEPARATOR) ||
  username.includes(SHARE_ENTRY_SEPARATOR);

export const mountName = (
  mount: { displayName: string; owner: string },
  taken: string[],
): string =>
  taken.includes(mount.displayName)
    ? `${mount.displayName} (${mount.owner})`
    : mount.displayName;

interface ItemDetails {
  exists: boolean;
  isPublic: boolean;
  sharedWith: string[];
}

export const sharingInfo = (data: any, targetUuid: string) => {
  let result: ItemDetails = {
    exists: false,
    isPublic: false,
    sharedWith: [] as string[],
  };

  const isMatch = (item: { uuid?: string }) => item.uuid === targetUuid;

  for (const categoryKey in data) {
    const categoryObject = data[categoryKey];

    if (typeof categoryObject !== "object" || categoryObject === null) {
      continue;
    }

    for (const bucketName in categoryObject) {
      const list = categoryObject[bucketName];

      if (Array.isArray(list) && list.some(isMatch)) {
        result.exists = true;

        if (bucketName === "public") {
          result.isPublic = true;
        } else {
          result.sharedWith.push(bucketName);
        }
      }
    }
  }

  return result;
};

export const shareGrants = (
  data: any,
  targetUuid: string,
  itemType?: Modes,
): Record<string, SharingPermissions> => {
  const grants: Record<string, SharingPermissions> = Object.create(null);
  const buckets =
    itemType !== undefined ? [itemType] : (Object.keys(data || {}) as string[]);

  for (const bucket of buckets) {
    const receivers = data?.[bucket];

    if (typeof receivers !== "object" || receivers === null) continue;

    for (const receiver in receivers) {
      if (receiver === PUBLIC_USER) continue;

      const entries = receivers[receiver];
      if (!Array.isArray(entries)) continue;

      const found = entries.find(
        (entry: { uuid?: string }) => entry.uuid === targetUuid,
      );

      if (found?.permissions) grants[receiver] = found.permissions;
    }
  }

  return grants;
};

export const getPermissions = (
  data: any,
  username: string,
  targetUuid: string,
  itemType?: Modes,
) => {
  const isMatch = (item: { uuid?: string }) => item.uuid === targetUuid;

  const categoriesToSearch =
    itemType !== undefined ? [itemType] : (Object.keys(data || {}) as string[]);

  for (const categoryKey of categoriesToSearch) {
    const categoryObject = data?.[categoryKey];

    if (typeof categoryObject !== "object" || categoryObject === null) {
      continue;
    }

    const userList = categoryObject[username];

    if (Array.isArray(userList)) {
      const foundItem = userList.find(isMatch);

      if (foundItem) {
        return foundItem.permissions || null;
      }
    }
  }

  return null;
};

export const modeFor = (itemType: ItemType): Modes =>
  itemType === ItemTypes.CHECKLIST ? Modes.CHECKLISTS : Modes.NOTES;

export const isRunaway = (username: string, from: string, to: string): boolean =>
  from !== to && from !== username;
