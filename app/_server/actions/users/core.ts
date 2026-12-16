import fs from "fs/promises";
import {
  CHECKLISTS_DIR,
  NOTES_DIR,
} from "@/app/_consts/files";
import { serverDeleteDir, serverRenamePath } from "../file";
import { Result, SanitisedUser, User } from "@/app/_types";
import { sanitizeUserForClient } from "@/app/_utils/user-sanitize-utils";
import { removeAllSessionsForUser } from "../session/store";
import { mutateUsers } from "./records";
import { grepItemUuids } from "@/app/_utils/grep-utils";
import { sweepOrphans } from "@/app/_server/actions/attachments/lifecycle";
import { removeAvatar } from "@/app/_server/actions/attachments/avatars";
import { isSafeUsername } from "@/app/_utils/path-utils";

export type UserUpdatePayload = {
  username?: string;
  passwordHash?: string;
  mfaSecret?: string;
  isAdmin?: boolean;
  avatarUrl?: string;
};

const USER_MISSING = "User not found";
const USERNAME_TAKEN = "Username already exists";
const USERNAME_UNSAFE = "Usernames can't contain slashes or start with a dot";
const HOME_STUCK = "Could not move the user's files to the new username";

export const usernameRefusal = (
  users: User[],
  username: string,
  self?: string
): string | null => {
  if (!isSafeUsername(username)) return USERNAME_UNSAFE;

  const wanted = username.toLowerCase();
  const taken = users.some(
    (user) => user.username !== self && user.username.toLowerCase() === wanted
  );

  return taken ? USERNAME_TAKEN : null;
};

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
    () => false
  );

const _moveHome = async (from: string, to: string): Promise<boolean> => {
  if (await _exists(to)) {
    console.error(`Refusing to move ${from} onto existing ${to}`);
    return false;
  }

  if (!(await _exists(from))) return true;

  try {
    await serverRenamePath(from, to);
    return true;
  } catch (error) {
    console.error(`Could not move ${from} to ${to}:`, error);
    return false;
  }
};

const _moveUserDirs = async (from: string, to: string): Promise<boolean> => {
  if (!isSafeUsername(from)) {
    console.error(`Not moving data folders for unsafe username ${from}`);
  } else {
    if (!(await _moveHome(CHECKLISTS_DIR(from), CHECKLISTS_DIR(to)))) {
      return false;
    }

    if (!(await _moveHome(NOTES_DIR(from), NOTES_DIR(to)))) {
      await _moveHome(CHECKLISTS_DIR(to), CHECKLISTS_DIR(from));
      return false;
    }
  }

  try {
    const { renameGrants } = await import("@/app/_server/actions/share/rename");

    await renameGrants(from, to);
  } catch (error) {
    console.warn(
      `Could not update sharing data for username change ${from} -> ${to}:`,
      error
    );
  }

  return true;
};

const _clearHome = async (username: string): Promise<void> => {
  const doomed = [
    ...(await grepItemUuids(CHECKLISTS_DIR(username))),
    ...(await grepItemUuids(NOTES_DIR(username))),
  ];

  try {
    await serverDeleteDir(CHECKLISTS_DIR(username));
    await serverDeleteDir(NOTES_DIR(username));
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

  const removed = await mutateUsers((users) => {
    const index = users.findIndex((user: User) => user.username === username);
    if (index === -1) return null;

    const blocked = _deletionRefusal(users, users[index]);
    if (blocked) {
      refusal = blocked;
      return null;
    }

    const [gone] = users.splice(index, 1);
    return gone;
  });

  if (!removed) return { success: false, error: refusal };

  await removeAllSessionsForUser(username);

  if (isSafeUsername(username)) {
    await _clearHome(username);
  } else {
    console.error(`Not deleting data folders for unsafe username ${username}`);
  }
  if (removed.uuid) await removeAvatar(removed.uuid);

  try {
    const { revokeGrants } = await import("@/app/_server/actions/share/rename");

    await revokeGrants(username);
  } catch (error) {
    console.error(`Could not revoke shares granted to ${username}:`, error);
  }

  return { success: true, data: null };
}

export async function _updateUserCore(
  targetUsername: string,
  updates: UserUpdatePayload
): Promise<Result<SanitisedUser>> {
  if (Object.keys(updates).length === 0) {
    return { success: false, error: "No updates provided." };
  }

  let refusal = USER_MISSING;

  const updatedUser = await mutateUsers(async (users) => {
    const userIndex = users.findIndex(
      (user: User) => user.username === targetUsername
    );
    if (userIndex === -1) return null;

    const nextName = updates.username;

    if (nextName && nextName !== targetUsername) {
      const blocked = usernameRefusal(users, nextName, targetUsername);
      if (blocked) {
        refusal = blocked;
        return null;
      }

      if (!(await _moveUserDirs(targetUsername, nextName))) {
        refusal = HOME_STUCK;
        return null;
      }
    }

    const next: User = { ...users[userIndex], ...updates };
    users[userIndex] = next;

    return next;
  });

  if (!updatedUser) return { success: false, error: refusal };

  return { success: true, data: sanitizeUserForClient(updatedUser)! };
}
