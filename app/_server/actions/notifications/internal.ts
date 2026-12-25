import path from "path";
import { AppNotification, AppNotificationData } from "@/app/_types";
import { NOTIFICATIONS_FILE } from "@/app/_consts/files";
import { validateNoPathTraversal } from "@/app/_utils/path-utils";
import { readJsonFile, writeJsonFile, ensureDir } from "@/app/_server/actions/file";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import { runQueued } from "@/app/_server/actions/lib/concurrency";

const DEDUP_WINDOW_MS = 60 * 60 * 1000;

const _getPath = (username: string): string => {
  if (!validateNoPathTraversal(username)) throw new Error(`Invalid notification recipient: ${username}`);
  return NOTIFICATIONS_FILE(username);
};

const _lane = (username: string): string => `notifications:${username}`;

const _read = async (username: string): Promise<AppNotification[]> => {
  const data = await readJsonFile(_getPath(username));
  return Array.isArray(data) ? data : [];
};

const _write = async (
  username: string,
  notifications: AppNotification[],
): Promise<void> => {
  const filePath = _getPath(username);
  await ensureDir(path.join(process.cwd(), path.dirname(filePath)));
  await writeJsonFile(notifications, filePath);
};

const _keyOf = (
  type: AppNotification["type"],
  data?: AppNotificationData,
): string | undefined => {
  if (type === "reminder") return data?.taskId;
  return type === "mention" ? data?.commentId : data?.itemId;
};

const _isSameTime = (one: string, other?: string): boolean =>
  one === other || Date.parse(one) === Date.parse(other ?? "");

const _rangFor = ({ data, createdAt }: AppNotification, remindAt?: string): boolean =>
  data?.remindAt ? _isSameTime(data.remindAt, remindAt) : new Date(remindAt ?? 0) <= new Date(createdAt);

const _isDuplicate = (
  existing: AppNotification[],
  type: AppNotification["type"],
  data?: AppNotificationData,
): boolean => {
  if (type === "assignment") return false;

  const cutoff = Date.now() - DEDUP_WINDOW_MS;
  const key = _keyOf(type, data);
  if (!key) return false;

  return existing.some(
    (n) =>
      n.type === type &&
      new Date(n.createdAt).getTime() > cutoff &&
      _keyOf(n.type, n.data) === key &&
      (type !== "reminder" || _rangFor(n, data?.remindAt)),
  );
};

const _buildNotification = (
  data: Omit<AppNotification, "id" | "createdAt">,
): AppNotification => ({
  ...data,
  link: undefined,
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
  createdAt: new Date().toISOString(),
});

export const readNotificationsForUser = _read;
export const writeNotificationsForUser = _write;

/** Non-server-action notification writer; only callable from trusted server code. */
export const notifyUser = async (
  username: string,
  data: Omit<AppNotification, "id" | "createdAt" | "link">,
): Promise<{ success: boolean }> => {
  try {
    const written = await runQueued(_lane(username), async () => {
      const existing = await _read(username);
      if (_isDuplicate(existing, data.type, data.data)) return false;

      await _write(username, [_buildNotification(data), ...existing]);
      return true;
    });

    if (written) {
      await broadcast({ type: "notification", action: "created", username });
    }
    return { success: true };
  } catch (error) {
    console.error("[notifications] notifyUser failed:", error);
    return { success: false };
  }
};