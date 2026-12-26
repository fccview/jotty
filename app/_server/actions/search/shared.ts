import path from "path";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { SharedMount } from "@/app/_types/sharing";
import { granted, modeFor } from "@/app/_utils/sharing-utils";
import { isPathSafe } from "@/app/_utils/path-utils";
import { grepFindFileByUuid } from "@/app/_utils/grep-utils";
import { resolveAccess, topMost } from "@/app/_server/actions/share/access";
import { homeOf } from "@/app/_server/actions/share/mode-dir";
import { mountDirOf, mountedPath, mountsFor } from "@/app/_server/actions/share/mounts";

export interface SharedScope {
  mode: Modes;
  username: string;
  mounts: SharedMount[];
  folders: string[];
  uuids: string[];
  roots: string[];
}

export interface SharedPlacement {
  uuid?: string;
  owner: string;
  category: string;
}

const _lower = (uuid: string) => uuid.toLowerCase();

export const sharedScope = async (type: ItemTypes, username: string): Promise<SharedScope> => {
  const mode = modeFor(type);
  const mounts = await mountsFor(mode, username);
  const dirs = Array.from(
    new Set(mounts.filter((mount) => !mount.isImplicit).map((mount) => mountDirOf(mode, mount))),
  );

  return {
    mode,
    username,
    mounts,
    folders: dirs.map((dir) => `${dir}${path.sep}`),
    uuids: mounts.flatMap((mount) => mount.itemUuids || []).map(_lower),
    roots: topMost(dirs),
  };
};

export const looseFiles = async (scope: SharedScope): Promise<string[]> => {
  const loose = scope.mounts.flatMap((mount) =>
    (mount.itemUuids || []).map((uuid) => ({ owner: mount.owner, uuid })),
  );
  const found = await Promise.all(
    loose.map(({ owner, uuid }) => grepFindFileByUuid(homeOf(scope.mode, owner), uuid)),
  );
  const files = found.flatMap((hit) => (hit ? [hit.filePath] : []));
  return Array.from(new Set(files)).filter(
    (filePath) => !scope.roots.some((root) => isPathSafe(root, filePath)),
  );
};

const _mountOf = (scope: SharedScope, filePath: string, uuid?: string) => {
  const id = uuid && _lower(uuid);
  return (
    scope.mounts.find((mount) => mount.isImplicit && id && mount.itemUuids?.some((each) => _lower(each) === id)) ??
    scope.mounts.find((mount) => !mount.isImplicit && isPathSafe(mountDirOf(scope.mode, mount), filePath))
  );
};

export const sharedPlacement = async (
  scope: SharedScope,
  filePath: string,
): Promise<SharedPlacement | null> => {
  const access = await resolveAccess(scope.mode, filePath);
  if (!access || access.owner === scope.username) return null;
  if (!granted(access.users[scope.username], PermissionTypes.READ)) return null;

  const mount = _mountOf(scope, filePath, access.uuid);
  if (!mount) return null;

  const category = path
    .relative(homeOf(scope.mode, access.owner), path.dirname(filePath))
    .split(path.sep)
    .join("/");

  return { uuid: access.uuid, owner: access.owner, category: mountedPath(mount, category) };
};
