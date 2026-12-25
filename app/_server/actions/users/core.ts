import fs from "fs/promises";
import path from "path";
import { getTranslations } from "next-intl/server";
import {
  CHECKLISTS_DIR,
  DATA_DIR,
  NOTES_DIR,
  NOTIFICATIONS_FILE,
} from "@/app/_consts/files";
import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { NOTES_FOLDER } from "@/app/_consts/notes";
import { serverDeleteDir, serverRenamePath } from "../file";
import { HeldName, Result, SanitisedUser, User } from "@/app/_types";
import { sanitizeUserForClient } from "@/app/_utils/user-sanitize-utils";
import { getSessionId, removeAllSessionsForUser } from "../session/store";
import { mutateUsers } from "./records";
import { defaultKeyDir } from "../pgp/key-dir";
import { settleMfaSecret } from "../mfa/secret";
import { grepItemUuids } from "@/app/_utils/grep-utils";
import { sweepOrphans } from "@/app/_server/actions/attachments/lifecycle";
import { removeAvatar } from "@/app/_server/actions/attachments/avatars";
import { isOwnFolderName, isSafeUsername } from "@/app/_utils/path-utils";
import { breaksSharedWith, foldName, isPublicUser } from "@/app/_utils/sharing-utils";
import { holdName, isOnHold, releaseHold, retryHold, settleHold } from "./name-holds";
import { randomUUID } from "crypto";

export type UserUpdatePayload = {
  username?: string;
  passwordHash?: string;
  isAdmin?: boolean;
  avatarUrl?: string;
};

const USER_MISSING = "User not found";

export enum AccountRefusal {
  TAKEN = "usernameTaken",
  UNSAFE = "usernameUnsafe",
  UNSHAREABLE = "usernameUnshareable",
  RESERVED = "usernameReserved",
  ON_HOLD = "usernameOnHold",
  HOME_STUCK = "userHomeStuck",
  HOME_SPLIT = "userHomeSplit",
  RENAME_STRANDED = "userRenameStranded",
}

export const accountRefusal = async (refusal: AccountRefusal): Promise<string> =>
  (await getTranslations("errors"))(refusal);

export const homeRefusal = (username: string): AccountRefusal | null =>
  isSafeUsername(username) ? null : AccountRefusal.UNSAFE;

export const usernameRefusal = (
  users: User[],
  username: string,
  self?: string
): AccountRefusal | null => {
  if (!isSafeUsername(username)) return AccountRefusal.UNSAFE;
  if (breaksSharedWith(username)) return AccountRefusal.UNSHAREABLE;
  if (isPublicUser(username)) return AccountRefusal.RESERVED;

  const wanted = foldName(username);
  const taken = users.some(
    (user) => user.username !== self && foldName(user.username) === wanted
  );

  return taken ? AccountRefusal.TAKEN : null;
};

export const newNameRefusal = async (
  users: User[],
  username: string,
  self?: User
): Promise<AccountRefusal | null> =>
  usernameRefusal(users, username, self?.username) ??
  ((await isOnHold(username, self?.uuid)) ? AccountRefusal.ON_HOLD : null);

const _deletionRefusal = (users: User[], target: User): string | null => {
  if (target.isSuperAdmin) {
    return "Cannot delete the super admin (system owner)";
  }

  const adminCount = users.filter((user) => user.isAdmin).length;
  if (target.isAdmin && adminCount === 1) {
    return "Cannot delete the last admin user";
  }

  return null;
};

const _exists = (dir: string): Promise<boolean> =>
  fs.access(dir).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  );

const _isSameDir = async (left: string, right: string): Promise<boolean> => {
  try {
    const [a, b] = await Promise.all([fs.stat(left), fs.stat(right)]);
    return a.dev === b.dev && a.ino === b.ino;
  } catch (error) {
    console.error(`Could not compare ${left} and ${right}:`, error);
    return false;
  }
};

const _moveHome = async (from: string, to: string): Promise<boolean> => {
  try {
    const hasSource = await _exists(from);

    if ((await _exists(to)) && !(hasSource && (await _isSameDir(from, to)))) {
      console.error(`Refusing to move ${from} onto existing ${to}`);
      return false;
    }

    if (hasSource) await serverRenamePath(from, to);
    return true;
  } catch (error) {
    console.error(`Could not move ${from} to ${to}:`, error);
    return false;
  }
};

type Home = { checklists: string; notes: string };

const _homeIn = (folder: string, username: string): string | null => {
  const root = path.join(DATA_DIR, folder);
  return isOwnFolderName(root, username) ? path.join(root, username) : null;
};

const _homeOf = (username: string): Home | null => {
  const checklists = _homeIn(CHECKLISTS_FOLDER, username);
  const notes = _homeIn(NOTES_FOLDER, username);
  return checklists && notes ? { checklists, notes } : null;
};

const _moveHomes = async (home: Home, to: string): Promise<AccountRefusal | null> => {
  if (!(await _moveHome(home.checklists, CHECKLISTS_DIR(to)))) {
    return AccountRefusal.HOME_STUCK;
  }

  if (await _moveHome(home.notes, NOTES_DIR(to))) return null;

  if (await _moveHome(CHECKLISTS_DIR(to), home.checklists)) return AccountRefusal.HOME_STUCK;

  console.error(
    `Checklists for ${home.checklists} are stranded in ${CHECKLISTS_DIR(to)}, move them back by hand`
  );
  return AccountRefusal.HOME_SPLIT;
};

const _tidyInbox = async (from: string, to: string): Promise<void> => {
  if (!(await _moveHome(NOTIFICATIONS_FILE(from), NOTIFICATIONS_FILE(to)))) {
    console.warn(`Notifications for ${from} did not follow the rename to ${to}`);
  }
};

const _moveUserDirs = async (from: string, to: string): Promise<AccountRefusal | null> => {
  const home = _homeOf(from);
  const keys = home && { from: defaultKeyDir(from), to: defaultKeyDir(to) };

  if (keys && !(await _moveHome(keys.from, keys.to))) return AccountRefusal.HOME_STUCK;

  if (!home) {
    console.error(`Not moving data folders for ${from}, its name does not point at a folder of its own`);
  } else {
    const stuck = await _moveHomes(home, to);
    if (stuck) {
      if (keys && !(await _moveHome(keys.to, keys.from))) {
        console.error(`Keys for ${from} are stranded in ${keys.to}, move them back by hand`);
      }
      return stuck;
    }
    await _tidyInbox(from, to);
  }

  return null;
};

const _clearHome = async (username: string, home: Home): Promise<void> => {
  const doomed = [
    ...(await grepItemUuids(home.checklists)),
    ...(await grepItemUuids(home.notes)),
  ];

  try {
    await serverDeleteDir(home.checklists);
    await serverDeleteDir(home.notes);
    await fs.rm(defaultKeyDir(username), { recursive: true, force: true });
    await fs.rm(NOTIFICATIONS_FILE(username), { force: true });
  } catch (error) {
    console.warn(
      `Warning: Could not clean up data files for ${username}:`,
      error
    );
  }

  await sweepOrphans(doomed);
};

export async function _deleteUserCore(username: string): Promise<Result<null>> {
  let refusal = USER_MISSING;
  let hold: HeldName | undefined;

  const removed = await mutateUsers(async (users) => {
    const index = users.findIndex((user: User) => user.username === username);
    if (index === -1) return null;

    const blocked = _deletionRefusal(users, users[index]);
    if (blocked) {
      refusal = blocked;
      return null;
    }

    hold = await holdName({ username, uuid: users[index].uuid });
    const [gone] = users.splice(index, 1);
    return gone;
  });

  if (!removed) {
    if (hold) await releaseHold(hold);
    return { success: false, error: refusal };
  }

  await removeAllSessionsForUser(username);

  const home = _homeOf(username);

  if (home) {
    await _clearHome(username, home);
  } else {
    console.error(`Not deleting data folders for ${username}, its name does not point at a folder of its own`);
  }
  if (removed.uuid) await removeAvatar(removed.uuid);

  await settleHold(hold!);

  return { success: true, data: null };
}

type UserUpdate = Result<SanitisedUser> & { stillSignedIn?: boolean };

export async function _updateUserCore(
  targetUsername: string,
  updates: UserUpdatePayload,
  seesHolds = false
): Promise<UserUpdate> {
  if (Object.keys(updates).length === 0) {
    return { success: false, error: "No updates provided." };
  }

  let refusal = USER_MISSING;
  let moved = false;
  let hold: HeldName | undefined;

  if (updates.username) await retryHold(updates.username);

  const updatedUser = await mutateUsers(async (users) => {
    const userIndex = users.findIndex(
      (user: User) => user.username === targetUsername
    );
    if (userIndex === -1) return null;

    const mfaSecret = updates.passwordHash
      ? await settleMfaSecret(users[userIndex])
      : users[userIndex].mfaSecret;
    const nextName = updates.username;

    if (nextName && nextName !== targetUsername) {
      const blocked =
        (await newNameRefusal(users, nextName, users[userIndex])) ??
        (await _moveUserDirs(targetUsername, nextName));

      if (blocked) {
        const veiled = blocked === AccountRefusal.ON_HOLD && !seesHolds;
        refusal = await accountRefusal(veiled ? AccountRefusal.TAKEN : blocked);
        return null;
      }

      moved = true;
      users[userIndex].uuid ||= randomUUID();
      hold = await holdName({
        username: targetUsername,
        newName: nextName,
        uuid: users[userIndex].uuid,
      });
    }

    const isAdminByHand =
      updates.isAdmin !== undefined && updates.isAdmin !== users[userIndex].isAdmin;
    const next: User = { ...users[userIndex], ...updates, mfaSecret };
    if (isAdminByHand) delete next.isSsoAdmin;
    users[userIndex] = next;

    return next;
  });

  if (!updatedUser && moved) {
    if (hold) await releaseHold(hold);
    const stranded = await _moveUserDirs(updates.username!, targetUsername);
    if (stranded) console.error(`Rename of ${targetUsername} failed after its folders moved to ${updates.username}`);
    return {
      success: false,
      error: await accountRefusal(stranded ? AccountRefusal.RENAME_STRANDED : AccountRefusal.HOME_STUCK),
    };
  }

  if (!updatedUser) return { success: false, error: refusal };

  const data = sanitizeUserForClient(updatedUser)!;

  if (moved) {
    await removeAllSessionsForUser(targetUsername);
    await settleHold(hold!);
    await retryHold(updates.username!);
  } else if (updates.passwordHash && !(await removeAllSessionsForUser(targetUsername, await getSessionId()))) {
    return { success: true, data, stillSignedIn: true };
  }

  return { success: true, data };
}
