import path from "path";
import fs from "fs/promises";
import { Item } from "@/app/_types";
import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { UNCATEGORIZED } from "@/app/_consts/notes";
import { ChecklistsTypes, Modes, NotificationTargets } from "@/app/_types/enums";
import { parseMarkdown, listToMarkdown } from "@/app/_utils/checklist-utils";
import { extractYamlMetadata } from "@/app/_utils/yaml-metadata-utils";
import { serverWriteFile } from "@/app/_server/actions/file";
import { updateItem } from "@/app/_utils/item-tree-utils";
import { notifyUser } from "@/app/_server/actions/notifications/internal";
import { peopleOn } from "@/app/_server/actions/share/queries";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import { itemLane, runQueued } from "@/app/_server/actions/lib/concurrency";
import { grepExtractField } from "@/app/_utils/grep-utils";
import { boxedShell } from "@/app/_utils/shell-utils";

let _isRunning = false;

type Replies = Map<string, boolean>;

const _heard: Map<string, Map<string, Replies>> = (globalThis.__jottyHeardBells ??= new Map());

const _bellOf = (item: Item): string => `${item.id}:${item.reminder?.datetime}`;

const _findFilesWithReminders = async (rootDir: string): Promise<string[] | null> => {
  try {
    const stdout = await boxedShell(
      'grep -rl --include="*.md" -e "reminder:" -- "$1" 2>/dev/null || true',
      [rootDir],
    );
    return stdout.trim().split("\n").filter(Boolean);
  } catch (error) {
    console.error("Failed to scan for reminders:", error);
    return null;
  }
};

const _withReminder = (items: Item[]): Item[] =>
  items.flatMap((item) => [
    ...(item.reminder ? [item] : []),
    ..._withReminder(item.children || []),
  ]);

const _isDue = (item: Item, now: number): boolean =>
  !item.isArchived && new Date(item.reminder!.datetime).getTime() <= now;

const _whoHeard = (filePath: string, standing: Item[]): Map<string, Replies> => {
  const bells = new Set(standing.map(_bellOf));
  const heard = _heard.get(filePath) ?? new Map<string, Replies>();
  heard.forEach((_, bell) => bells.has(bell) || heard.delete(bell));
  if (heard.size === 0) _heard.delete(filePath);
  return heard;
};

const _remindFile = async (
  filePath: string,
  checklistsRoot: string,
  now: number,
): Promise<void> => {
  const uuid = await grepExtractField(filePath, "uuid");
  if (!uuid) {
    console.warn(`[reminders] skipping list without uuid: ${filePath}`);
    return;
  }

  await runQueued(itemLane(Modes.CHECKLISTS, uuid), async () => {
    const relPath = path.relative(checklistsRoot, filePath);
    const parts = relPath.split(path.sep);
    if (parts.length < 2) return;

    const owner = parts[0];
    const filename = parts[parts.length - 1];
    const listId = filename.replace(/\.md$/, "");
    const category = parts.slice(1, -1).join("/") || UNCATEGORIZED;

    const content = await fs.readFile(filePath, "utf-8");
    if (extractYamlMetadata(content).metadata.uuid !== uuid) return;

    const stats = await fs.stat(filePath);
    const list = parseMarkdown(
      content,
      listId,
      category,
      owner,
      false,
      { birthtime: stats.birthtime, mtime: stats.mtime },
      filePath,
    );

    if (list.type !== ChecklistsTypes.KANBAN) return;

    const standing = _withReminder(list.items);
    const heard = _whoHeard(filePath, standing);
    const dueItems = standing.filter(
      (item) => _isDue(item, now) && (!item.reminder!.notified || heard.has(_bellOf(item))),
    );
    if (dueItems.length === 0) return;

    const sharees = await peopleOn(Modes.CHECKLISTS, filePath);
    const recipients = Array.from(new Set([owner, ...sharees]));

    _heard.set(filePath, heard);
    const forgetSettled = () => {
      dueItems.map(_bellOf).forEach((bell) => {
        if (!recipients.some((name) => heard.get(bell)?.get(name) === false)) heard.delete(bell);
        heard.get(bell)?.forEach((reached, name, replies) => reached && replies.delete(name));
      });
      if (heard.size === 0) _heard.delete(filePath);
    };

    let updatedItems = list.items;
    for (const item of dueItems) {
      const replies: Replies = heard.get(_bellOf(item)) ?? new Map();
      heard.set(_bellOf(item), replies);
      const waiting = recipients.filter((name) =>
        item.reminder!.notified ? replies.get(name) === false : !replies.get(name),
      );
      for (const username of waiting) {
        const { success } = await notifyUser(username, {
          type: "reminder",
          title: "",
          message: "",
          titleKey: "reminderTitle",
          messageKey: "reminderMessage",
          messageVars: {
            task: item.text,
            board: list.title,
          },
          data: {
            itemId: list.uuid,
            itemType: NotificationTargets.CHECKLIST,
            taskId: item.id,
            remindAt: item.reminder!.datetime,
          },
        });
        replies.set(username, success);
      }

      updatedItems = updateItem(updatedItems, item.id, (it) => ({
        ...it,
        reminder: it.reminder
          ? { ...it.reminder, notified: true }
          : undefined,
      }));
    }

    if (dueItems.every((item) => item.reminder!.notified)) return forgetSettled();

    const updatedList = {
      ...list,
      items: updatedItems,
      updatedAt: new Date().toISOString(),
    };

    await serverWriteFile(filePath, listToMarkdown(updatedList));
    forgetSettled();

    await broadcast({
      type: "checklist",
      action: "updated",
      entityId: updatedList.uuid,
      username: owner,
    });
  });
};

export const scanReminders = async (): Promise<void> => {
  if (_isRunning) return;
  _isRunning = true;

  try {
    const checklistsRoot = path.join(
      process.cwd(),
      "data",
      CHECKLISTS_FOLDER,
    );

    try {
      await fs.access(checklistsRoot);
    } catch {
      return;
    }

    const files = await _findFilesWithReminders(checklistsRoot);
    if (!files) return;

    const listed = new Set(files);
    _heard.forEach((_, filePath) => listed.has(filePath) || _heard.delete(filePath));

    const now = Date.now();

    for (const filePath of files) {
      try {
        await _remindFile(filePath, checklistsRoot, now);
      } catch (err) {
        console.error(`[reminders] failed to process ${filePath}:`, err);
      }
    }
  } catch (err) {
    console.error("[reminders] scan failed:", err);
  } finally {
    _isRunning = false;
  }
};
