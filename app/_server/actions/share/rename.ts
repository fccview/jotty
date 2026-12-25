import path from "path";
import fs from "fs/promises";
import {
  readJsonFile,
  serverReadExisting,
  serverWriteFile,
} from "@/app/_server/actions/file";
import { revalidateTag } from "next/cache";
import { Modes } from "@/app/_types/enums";
import { SharingPermissions } from "@/app/_types/core";
import { HeldLeftover, User } from "@/app/_types";
import { DATA_DIR, USERS_FILE } from "@/app/_consts/files";
import { CATEGORY_INFO_FILE, SHARED_WITH_KEY } from "@/app/_consts/sharing";
import { parseSharedWith, toSharedWith } from "@/app/_utils/sharing-utils";
import { grepExtractFrontmatter, searchFiles } from "@/app/_utils/grep-utils";
import { itemLane, runQueued } from "@/app/_server/actions/lib/concurrency";
import {
  extractYamlMetadata,
  updateYamlMetadata,
} from "@/app/_utils/yaml-metadata-utils";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import { isCatInfoBroken, mutateCatInfo } from "./category-info";
import { dropMounts } from "./mounts";

const RENAMED_MODES = [Modes.NOTES, Modes.CHECKLISTS];

type Grants = Record<string, SharingPermissions>;
type Reshape = (users: Grants) => Grants | null;
export type Cleanup = {
  touched: number;
  left: HeldLeftover[];
  unread: boolean;
  clean: boolean;
};

enum Outcome {
  WRITTEN,
  UNTOUCHED,
  STUCK,
}

const _modeTag = (mode: Modes): string =>
  mode === Modes.CHECKLISTS ? "layout-checklists" : "layout-notes";

const _refresh = (mode: Modes): void => {
  dropMounts(mode);
  try {
    revalidateTag(_modeTag(mode), { expire: 0 });
  } catch (error) {
    console.warn(`Could not revalidate ${mode} outside a request:`, error);
  }
};

const _isGone = (target: string): Promise<boolean> =>
  fs.access(target).then(
    () => false,
    (error: NodeJS.ErrnoException) => error.code === "ENOENT",
  );

const _swapKey =
  (oldName: string, newName: string): Reshape =>
  (users) => {
    const perms = users[oldName];
    if (!perms) return null;

    const next = { ...users, [newName]: perms };
    delete next[oldName];

    return next;
  };

const _dropKey =
  (username: string): Reshape =>
  (users) => {
    if (!users[username]) return null;

    const next = { ...users };
    delete next[username];

    return next;
  };

const _reshapeFile = async (
  filePath: string,
  reshape: Reshape,
): Promise<Outcome> => {
  const content = await serverReadExisting(filePath);
  if (content === null) return (await _isGone(filePath)) ? Outcome.UNTOUCHED : Outcome.STUCK;

  const { metadata } = extractYamlMetadata(content);
  const parsed = parseSharedWith(metadata[SHARED_WITH_KEY]);
  if (!parsed || parsed.optedOut) return Outcome.UNTOUCHED;

  const reshaped = reshape(parsed.users);
  if (!reshaped) return Outcome.UNTOUCHED;

  await serverWriteFile(
    filePath,
    updateYamlMetadata(content, { [SHARED_WITH_KEY]: toSharedWith(reshaped) }),
  );
  return Outcome.WRITTEN;
};

const _laneOf = async (mode: Modes, filePath: string): Promise<string> => {
  const uuid = (await grepExtractFrontmatter(filePath))?.uuid;
  return typeof uuid === "string" ? itemLane(mode, uuid) : `${mode}:${filePath}`;
};

const _reshapeCat = async (dir: string, reshape: Reshape): Promise<Outcome> => {
  if (await isCatInfoBroken(dir)) return Outcome.STUCK;

  let wanted = false;
  const written = await mutateCatInfo(dir, (info) => {
    if (!info.sharing?.users) return null;

    const reshaped = reshape(info.sharing.users);
    if (!reshaped) return null;

    wanted = true;
    return { ...info, sharing: { ...info.sharing, users: reshaped } };
  });

  if (written) return Outcome.WRITTEN;
  return wanted ? Outcome.STUCK : Outcome.UNTOUCHED;
};

const _inJson = (text: string): string => JSON.stringify(text).slice(1, -1);

const _inQuotedYaml = (text: string): string => text.replaceAll("'", "''");

const _spellings = (username: string): string[] =>
  Array.from(new Set([username, _inJson(username), _inQuotedYaml(username)]));

const _anAccountIsUnread = async (
  modeDir: string,
  texts: string[],
): Promise<boolean> => {
  const users: User[] | null = await readJsonFile(USERS_FILE);
  if (!Array.isArray(users)) return true;

  for (const { username } of users) {
    const home = path.join(modeDir, username);
    if (await _isGone(home)) continue;

    for (const include of ["*.md", CATEGORY_INFO_FILE]) {
      if (!(await searchFiles(home, texts, include)).complete) return true;
    }
  }
  return false;
};

const _reshapeGrants = async (
  username: string,
  reshape: Reshape,
): Promise<Cleanup> => {
  let touched = 0;
  let unread = false;
  const stuck = new Map<string, number>();

  for (const mode of RENAMED_MODES) {
    const modeDir = path.join(process.cwd(), DATA_DIR, mode);
    if (await _isGone(modeDir)) continue;

    const items = await searchFiles(modeDir, _spellings(username), "*.md");
    const folders = await searchFiles(modeDir, _spellings(username), CATEGORY_INFO_FILE);
    if (!items.complete || !folders.complete) {
      unread = unread || (await _anAccountIsUnread(modeDir, _spellings(username)));
    }
    const before = touched;

    const errands = [
      ...items.files.map((filePath) => ({
        filePath,
        run: async () =>
          runQueued(await _laneOf(mode, filePath), () => _reshapeFile(filePath, reshape)),
      })),
      ...folders.files.map((filePath) => ({
        filePath,
        run: () => _reshapeCat(path.dirname(filePath), reshape),
      })),
    ];

    for (const { filePath, run } of errands) {
      let outcome = Outcome.STUCK;
      try {
        outcome = await run();
      } catch (error) {
        console.error(`Failed reshaping share in ${filePath}:`, error);
      }

      if (outcome === Outcome.WRITTEN) touched += 1;
      if (outcome === Outcome.STUCK) {
        const owner = path.relative(modeDir, filePath).split(path.sep)[0];
        stuck.set(owner, (stuck.get(owner) || 0) + 1);
      }
    }

    if (touched > before) _refresh(mode);
  }

  const left = Array.from(stuck, ([owner, count]) => ({ owner, count }));

  return { touched, left, unread, clean: !unread && left.length === 0 };
};

export const renameGrants = async (
  oldName: string,
  newName: string,
): Promise<Cleanup> => _reshapeGrants(oldName, _swapKey(oldName, newName));

export const revokeGrants = async (username: string): Promise<Cleanup> => {
  const cleanup = await _reshapeGrants(username, _dropKey(username));

  RENAMED_MODES.forEach(_refresh);

  await broadcast({ type: "sharing", action: "deleted", username });

  return cleanup;
};
