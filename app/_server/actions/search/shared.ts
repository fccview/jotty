import path from "path";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { SharedMount } from "@/app/_types/sharing";
import { granted, modeFor } from "@/app/_utils/sharing-utils";
import { isPathSafe } from "@/app/_utils/path-utils";
import { resolveAccess } from "@/app/_server/actions/share/access";
import { mountedPath, mountsFor, userDirFor } from "@/app/_server/actions/share/mounts";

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

const _ownerDir = (mode: Modes, owner: string) => path.join(process.cwd(), userDirFor(mode, owner));

const _mountDir = (mode: Modes, mount: SharedMount) =>
  mount.isImplicit ? _ownerDir(mode, mount.owner) : path.join(_ownerDir(mode, mount.owner), mount.categoryPath);

const _topMost = (dirs: string[]) =>
  dirs.filter((dir) => !dirs.some((other) => other !== dir && isPathSafe(other, dir)));

export const sharedScope = async (type: ItemTypes, username: string): Promise<SharedScope> => {
  const mode = modeFor(type);
  const mounts = await mountsFor(mode, username);
  const dirs = Array.from(new Set(mounts.map((mount) => _mountDir(mode, mount))));

  return {
    mode,
    username,
    mounts,
    folders: mounts.filter((mount) => !mount.isImplicit).map((mount) => `${_mountDir(mode, mount)}${path.sep}`),
    uuids: mounts.flatMap((mount) => mount.itemUuids || []).map((uuid) => uuid.toLowerCase()),
    roots: _topMost(dirs),
  };
};

const _mountOf = (scope: SharedScope, filePath: string, uuid?: string) => {
  const id = uuid?.toLowerCase();
  return (
    scope.mounts.find((mount) => mount.isImplicit && id && mount.itemUuids?.some((each) => each.toLowerCase() === id)) ??
    scope.mounts.find((mount) => !mount.isImplicit && isPathSafe(_mountDir(scope.mode, mount), filePath))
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
    .relative(_ownerDir(scope.mode, access.owner), path.dirname(filePath))
    .split(path.sep)
    .join("/");

  return { uuid: access.uuid, owner: access.owner, category: mountedPath(mount, category) };
};
