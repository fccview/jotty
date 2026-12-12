import path from "path";
import fs from "fs/promises";
import { Modes, PermissionTypes } from "@/app/_types/enums";
import { SharingPermissions } from "@/app/_types/core";
import { SharedMount } from "@/app/_types/sharing";
import {
  DATA_DIR,
  RESERVED_DIRS,
  NOTES_DIR,
  CHECKLISTS_DIR,
} from "@/app/_consts/files";
import { granted as holds, mountName, parseSharedWith } from "@/app/_utils/sharing-utils";
import { currentFrontmatterOf, forgetFrontmatter } from "@/app/_server/actions/lib/frontmatter-memo";
import { SHARED_WITH_KEY } from "@/app/_consts/sharing";
import {
  getOrCompute,
  dropByPrefix,
  isFolderInfo,
} from "@/app/_server/actions/lib/metadata-cache";
import { listMounts, catAccess } from "./access";
import { readCatInfo } from "./category-info";
import { isPathSafe } from "@/app/_utils/path-utils";

const MOUNTS_CACHE_PREFIX = "mounts:";

interface MountableItem {
  uuid?: string;
  category?: string;
  sharedWith?: string | string[];
}

export const userDirFor = (mode: Modes, username: string): string =>
  mode === Modes.CHECKLISTS ? CHECKLISTS_DIR(username) : NOTES_DIR(username);

const _ownTopNames = async (
  mode: Modes,
  username: string,
): Promise<string[]> => {
  const dir = path.join(process.cwd(), userDirFor(mode, username));
  const excluded = RESERVED_DIRS;

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && !excluded.includes(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
};

const _mountsKey = (mode: Modes, username: string): string =>
  `${MOUNTS_CACHE_PREFIX}${mode}:${username}`;

export const homeOf = (mode: Modes, username: string): string =>
  path.join(process.cwd(), userDirFor(mode, username));

const _samePerms = (a: SharingPermissions, b: SharingPermissions): boolean =>
  Object.values(PermissionTypes).every((key) => holds(a, key) === holds(b, key));

const _alreadyMounted = (uuid: string | null, granted: SharingPermissions, mounts: SharedMount[]) =>
  uuid !== null &&
  mounts.some(
    (mount) => mount.isImplicit && mount.itemUuids?.includes(uuid) && _samePerms(mount.permissions, granted),
  );

const _touchesViewer = async (
  mode: Modes,
  filePath: string,
  username: string,
  mounts: SharedMount[],
): Promise<boolean> => {
  if (isPathSafe(homeOf(mode, username), filePath)) return false;
  forgetFrontmatter(filePath);
  const metadata = await currentFrontmatterOf(filePath);
  const uuid = typeof metadata?.uuid === "string" ? metadata.uuid : null;
  const granted = parseSharedWith(metadata?.[SHARED_WITH_KEY])?.users[username];
  if (granted) return !_alreadyMounted(uuid, granted, mounts);
  return mounts.some(
    (mount) =>
      mount.isImplicit &&
      (uuid ? mount.itemUuids?.includes(uuid) : isPathSafe(homeOf(mode, mount.owner), filePath)),
  );
};

export const mountDirOf = (mode: Modes, mount: SharedMount): string =>
  path.join(homeOf(mode, mount.owner), mount.categoryPath);

const _folderTouchesViewer = async (
  mode: Modes,
  infoPath: string,
  username: string,
  mounts: SharedMount[],
): Promise<boolean> => {
  if (isPathSafe(homeOf(mode, username), infoPath)) return false;
  const folder = path.dirname(infoPath);
  const info = await readCatInfo(folder);
  const granted = info.sharing?.users?.[username];
  const folders = mounts.filter((mount) => !mount.isImplicit);
  const here = folders.find((mount) => mountDirOf(mode, mount) === folder);

  if (here) return !granted || here.categoryUuid !== info.uuid || !_samePerms(here.permissions, granted);
  if (!granted) return false;
  return !folders.some((mount) => isPathSafe(mountDirOf(mode, mount), folder));
};

const _patchMounts =
  (mode: Modes, username: string) =>
  async (paths: string[], current: SharedMount[]): Promise<SharedMount[] | null> => {
    for (const filePath of paths) {
      const touches = isFolderInfo(filePath) ? _folderTouchesViewer : _touchesViewer;
      if (await touches(mode, filePath, username, current)) return null;
    }
    return current;
  };

const _cachedMounts = async (
  mode: Modes,
  username: string,
): Promise<SharedMount[]> => {
  const watched = path.join(process.cwd(), DATA_DIR, mode);

  return getOrCompute(
    _mountsKey(mode, username),
    watched,
    () => listMounts(mode, username),
    _patchMounts(mode, username),
    true,
  );
};

export const shareFactsKey = (mode: Modes, dir: string): string =>
  `${MOUNTS_CACHE_PREFIX}${mode}:share-facts:${dir}`;

export function dropMounts(mode: Modes) {
  dropByPrefix(`${MOUNTS_CACHE_PREFIX}${mode}:`);
}

export const mountsFor = async (
  mode: Modes,
  username: string,
): Promise<SharedMount[]> => {
  const [mounts, ownNames] = await Promise.all([
    _cachedMounts(mode, username),
    _ownTopNames(mode, username),
  ]);

  const taken = [...ownNames];

  return mounts.map((mount) => {
    const displayName = mountName(mount, taken);
    taken.push(displayName);
    return { ...mount, displayName };
  });
};

const _isUnder = (parent: string, category: string): boolean =>
  category === parent || category.startsWith(`${parent}/`);

export const mountedPath = (mount: SharedMount, category: string): string => {
  if (mount.isImplicit) return mount.displayName;

  const relative = category.slice(mount.categoryPath.length).replace(/^\//, "");
  return relative ? `${mount.displayName}/${relative}` : mount.displayName;
};

export const mountedItems = async <T extends MountableItem>(
  mode: Modes,
  username: string,
  mount: SharedMount,
  ownerItems: T[],
): Promise<T[]> => {
  const catCache = new Map<string, SharingPermissions | null>();
  const ownerDir = path.join(process.cwd(), userDirFor(mode, mount.owner));
  const allowed: T[] = [];

  for (const item of ownerItems) {
    const category = item.category || "";

    if (mount.isImplicit) {
      if (!item.uuid || !mount.itemUuids?.includes(item.uuid)) continue;

      allowed.push({
        ...item,
        category: mountedPath(mount, category),
        isShared: true,
        sharedFrom: mount.owner,
        permissions:
          parseSharedWith(item.sharedWith)?.users[username] ||
          mount.permissions,
        isLoose: true,
      });
      continue;
    }

    if (!_isUnder(mount.categoryPath, category)) continue;

    const explicit = parseSharedWith(item.sharedWith);

    if (explicit) {
      const perms = explicit.users[username];
      if (!perms) continue;

      allowed.push({
        ...item,
        category: mountedPath(mount, category),
        isShared: true,
        sharedFrom: mount.owner,
        permissions: perms,
      });
      continue;
    }

    if (!catCache.has(category)) {
      const access = await catAccess(mode, path.join(ownerDir, category));
      catCache.set(category, access?.users[username] || null);
    }

    const perms = catCache.get(category);
    if (!perms) continue;

    allowed.push({
      ...item,
      category: mountedPath(mount, category),
      isShared: true,
      sharedFrom: mount.owner,
      permissions: perms,
    });
  }

  return allowed;
};
