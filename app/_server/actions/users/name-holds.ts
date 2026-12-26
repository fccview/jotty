import { BROKEN_FILE_EXT, HELD_NAMES_FILE, USERS_FILE } from "@/app/_consts/files";
import { heldNamesSchema } from "@/app/_schemas/user-schemas";
import { HeldName, User } from "@/app/_types";
import { foldName, sameName } from "@/app/_utils/sharing-utils";
import path from "path";
import { readJsonFile, serverReadExisting, serverRenamePath, writeJsonFile } from "../file";
import { runQueued } from "../lib/concurrency";
import { withFileLock } from "../lib/file-lock";
import { removeAllSessionsForUser } from "../session/store";
import { hasLeftovers } from "./homes";
import { touchListFile } from "./records";

const _fullPath = () => path.join(process.cwd(), HELD_NAMES_FILE);

const _parse = (raw: string): HeldName[] | null => {
  try {
    const parsed = heldNamesSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    console.error(`${HELD_NAMES_FILE} has an unexpected shape:`, parsed.error.message);
  } catch (error) {
    console.error(`${HELD_NAMES_FILE} is not readable JSON:`, error);
  }
  return null;
};

export const heldNames = async (): Promise<HeldName[]> => {
  try {
    const raw = await serverReadExisting(_fullPath());
    return (raw && _parse(raw)) || [];
  } catch (error) {
    console.error(`Could not read ${HELD_NAMES_FILE}, holding nothing:`, error);
    return [];
  }
};

const _changeHolds = async (edit: (holds: HeldName[]) => HeldName[]): Promise<void> => {
  try {
    const fullPath = await touchListFile(HELD_NAMES_FILE);

    await withFileLock(fullPath, async () => {
      const raw = await serverReadExisting(fullPath);
      let holds = raw === null ? null : _parse(raw);

      if (!holds) {
        await serverRenamePath(fullPath, `${fullPath}${BROKEN_FILE_EXT}-${Date.now()}`);
        holds = [];
      }

      await writeJsonFile(edit(holds), HELD_NAMES_FILE);
    });
  } catch (error) {
    console.error(`Could not update ${HELD_NAMES_FILE}:`, error);
  }
};

const _isEntry = (hold: HeldName) => (entry: HeldName) =>
  entry.username === hold.username && entry.since === hold.since;

export const holdName = async (held: Omit<HeldName, "since" | "left">): Promise<HeldName> => {
  const hold: HeldName = { ...held, since: new Date().toISOString(), left: [] };
  await _changeHolds((holds) => [
    ...holds.filter((entry) => entry.username !== hold.username),
    hold,
  ]);
  return hold;
};

export const releaseHold = (hold: HeldName): Promise<void> =>
  _changeHolds((holds) => holds.filter((entry) => !_isEntry(hold)(entry)));

export const findHold = async (username: string): Promise<HeldName | undefined> =>
  (await heldNames()).find((hold) => sameName(hold.username, username));

export const isOnHold = async (username: string, uuid?: string): Promise<boolean> => {
  const hold = await findHold(username);
  return Boolean(hold) && !(uuid && hold!.uuid === uuid);
};

export const settleHold = (hold: HeldName): Promise<boolean> =>
  runQueued(`held-name:${foldName(hold.username)}`, async () => {
    try {
      const users: User[] | null = await readJsonFile(USERS_FILE);
      if (!Array.isArray(users)) return false;

      if (users.some((user) => user.username === hold.username)) {
        await releaseHold(hold);
        return true;
      }

      const isSignedOut = await removeAllSessionsForUser(hold.username);
      const heir = hold.newName && users.find((user) => user.uuid === hold.uuid)?.username;
      const { renameGrants, revokeGrants } = await import("../share/rename");
      const cleanup = heir
        ? await renameGrants(hold.username, heir)
        : await revokeGrants(hold.username);

      const files = !hold.newName && (await hasLeftovers(hold.username));

      if (cleanup.clean && !files && isSignedOut) {
        await releaseHold(hold);
        return true;
      }

      console.warn(`The name ${hold.username} stays on hold, some shares, files or sessions are still there`);
      const stuck = { ...hold, left: cleanup.left, unread: cleanup.unread, files };
      await _changeHolds((holds) => [
        ...holds.filter((entry) => entry.username !== hold.username),
        holds.find((entry) => entry.username === hold.username && entry.since !== hold.since) ?? stuck,
      ]);
    } catch (error) {
      console.error(`Could not clean up the shares of ${hold.username}:`, error);
    }
    return false;
  });

export const retryHold = async (username: string): Promise<boolean> => {
  const hold = await findHold(username);
  return hold ? settleHold(hold) : true;
};

export const settleHolds = async (): Promise<void> => {
  for (const hold of await heldNames()) await settleHold(hold);
};
