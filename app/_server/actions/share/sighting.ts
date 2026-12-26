import path from "path";
import { Modes, PermissionTypes } from "@/app/_types/enums";
import {
  grepClaimants,
  grepFindFileByUuid,
  isIndexed,
  type GrepFileResult,
} from "@/app/_utils/grep-utils";
import { canReachFile } from "./access";
import { homeOf, modeDir } from "./mode-dir";

export interface Sighting extends GrepFileResult {
  owner: string;
}

const _spot = (mode: Modes, { filePath, id }: GrepFileResult): Sighting => {
  const [owner, ...rest] = path.relative(modeDir(mode), filePath).split(path.sep);
  return { filePath, id, owner, category: rest.slice(0, -1).join("/") };
};

export const homeSpot = async (mode: Modes, uuid: string, owner: string): Promise<Sighting | null> => {
  const found = await grepFindFileByUuid(homeOf(mode, owner), uuid);
  return found && _spot(mode, found);
};

const _claims = async (mode: Modes, uuid: string): Promise<Sighting[]> => {
  const claimants = await grepClaimants(modeDir(mode), uuid);
  if (claimants.length) return claimants.map((found) => _spot(mode, found));

  const lone = await grepFindFileByUuid(modeDir(mode), uuid);
  return lone ? [_spot(mode, lone)] : [];
};

const _firstReadable = async (
  mode: Modes,
  username: string,
  spots: (Sighting | null)[],
): Promise<Sighting | null> => {
  for (const spot of spots) {
    if (spot && (await canReachFile(mode, spot.filePath, username, PermissionTypes.READ))) return spot;
  }
  return null;
};

const _twins = (claims: Sighting[], owner: string): Sighting[] =>
  claims.filter((claim) => claim.owner === owner);

export const isTwin = async (mode: Modes, uuid: string, owner: string): Promise<boolean> =>
  _twins(await _claims(mode, uuid), owner).length > 1;

export const twinsOf = async (mode: Modes, uuid: string): Promise<Sighting[]> => {
  const claims = await _claims(mode, uuid);
  const twins = claims.length ? _twins(claims, claims[0].owner) : [];
  return twins.length > 1 ? twins : [];
};

const _spotAmong = async (
  mode: Modes,
  uuid: string,
  username: string,
  claims: Sighting[],
): Promise<Sighting | null> => {
  const [keeper] = claims;
  if (!keeper) return null;

  const twins = _twins(claims, keeper.owner);
  if (twins.length < 2) return keeper;

  const pick = await homeSpot(mode, uuid, keeper.owner);
  return keeper.owner === username ? pick : _firstReadable(mode, username, [pick, ...twins]);
};

export const spotFor = async (mode: Modes, uuid: string, username: string): Promise<Sighting | null> =>
  _spotAmong(mode, uuid, username, await _claims(mode, uuid));

export const readSpot = async (mode: Modes, uuid: string, username: string): Promise<Sighting | null> => {
  const early = (await isIndexed()) ? null : await homeSpot(mode, uuid, username);
  if (early) return early;

  const claims = await _claims(mode, uuid);
  if (_twins(claims, username).length) return homeSpot(mode, uuid, username);

  const spot = await _spotAmong(mode, uuid, username, claims);
  return _firstReadable(mode, username, [spot, ...claims]);
};

export const ownersSpot = async (mode: Modes, uuid: string): Promise<Sighting | null> => {
  const [keeper] = await _claims(mode, uuid);
  return keeper ? homeSpot(mode, uuid, keeper.owner) : null;
};

export const openedSpot = async (mode: Modes, uuid: string, viewer?: string): Promise<Sighting | null> =>
  (viewer ? await readSpot(mode, uuid, viewer) : null) || ownersSpot(mode, uuid);

export const leftOut = async (
  mode: Modes,
  uuid: string,
  viewer: string,
  other: string,
): Promise<boolean> => {
  if (!(await twinsOf(mode, uuid)).length) return false;
  const opened = await openedSpot(mode, uuid, viewer);
  return !opened || !(await canReachFile(mode, opened.filePath, other, PermissionTypes.READ));
};
