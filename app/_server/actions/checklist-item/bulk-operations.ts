"use server";

import { revalidatePath } from "next/cache";
import path from "path";
import {
  getUserModeDir,
  serverWriteFile,
} from "@/app/_server/actions/file";
import { getListById } from "@/app/_server/actions/checklist/queries";
import {
  listToMarkdown,
  areAllItemsCompleted,
} from "@/app/_utils/checklist-utils";
import { listCascades } from "@/app/_server/actions/lib/cascade";
import { getUsername } from "@/app/_server/actions/users";
import { findUserRecord } from "@/app/_server/actions/users/records";
import { UNCATEGORIZED } from "@/app/_consts/notes";
import { Checklist, Result } from "@/app/_types";
import {
  CardPlacement,
  ItemTypes,
  Modes,
  PermissionTypes,
  TaskStatus,
  isKanbanType,
} from "@/app/_types/enums";
import { canReach } from "@/app/_server/actions/share/queries";
import { diskPath } from "@/app/_server/actions/share/target";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import { itemLane, runQueued } from "@/app/_server/actions/lib/concurrency";
import { sessionActor } from "@/app/_server/actions/lib/actor";
import { firstColumn, isDoneColumn } from "@/app/_consts/kanban";

const _createBulkItems = async (
  formData: FormData
): Promise<Result<Checklist>> => {
  try {
    const uuid = formData.get("uuid") as string;
    const itemsText = formData.get("itemsText") as string;

    const currentUser = await getUsername();

    const list = await getListById(uuid, currentUser);
    if (!list) {
      throw new Error("List not found");
    }

    const canEdit = await canReach(
      list.uuid!,
      ItemTypes.CHECKLIST,
      currentUser,
      PermissionTypes.EDIT
    );

    if (!canEdit) {
      throw new Error("Permission denied");
    }

    const now = new Date().toISOString();

    const lines = itemsText.split("\n").filter((line) => line.trim());
    const existing = list.items || [];
    const insertAtBottom =
      (await findUserRecord(currentUser))?.newItemInsertion === CardPlacement.BOTTOM;
    const firstOrder = insertAtBottom
      ? existing.reduce((max, item) => Math.max(max, item.order ?? 0), -1) + 1
      : 0;
    const status = firstColumn(list.statuses) as TaskStatus;
    const completed = isKanbanType(list.type) && isDoneColumn(list.statuses, status);
    const newItems = lines.map((text, index) => ({
      id: `${list.uuid}-${Date.now()}-${index}`,
      text: text.trim(),
      completed,
      order: firstOrder + index,
      createdBy: currentUser,
      createdAt: now,
      lastModifiedBy: currentUser,
      lastModifiedAt: now,
      ...(isKanbanType(list.type) && {
        status,
        timeEntries: [],
        history: [
          {
            status,
            timestamp: now,
            user: currentUser,
          },
        ],
      }),
    }));

    const updatedList = {
      ...list,
      items: insertAtBottom
        ? [...existing, ...newItems]
        : [
            ...newItems,
            ...existing.map((item) => ({ ...item, order: (item.order ?? 0) + lines.length })),
          ],
      updatedAt: new Date().toISOString(),
    };

    let filePath: string;

    if (list.isShared) {
      filePath = await diskPath(Modes.CHECKLISTS, currentUser, list);
    } else {
      const userDir = await getUserModeDir(Modes.CHECKLISTS);
      filePath = path.join(
        userDir,
        list.category || UNCATEGORIZED,
        `${list.id}.md`
      );
    }

    await serverWriteFile(filePath, listToMarkdown(updatedList as Checklist));

    try {
      revalidatePath("/");
    } catch (error) {
      console.warn(
        "Cache revalidation failed, but data was saved successfully:",
        error
      );
    }

    await broadcast({ type: "checklist", action: "updated", entityId: list.uuid, username: currentUser });

    return { success: true, data: updatedList as Checklist };
  } catch (error) {
    console.error("Error creating bulk items:", error);
    return { success: false, error: "Failed to create bulk items" };
  }
};

const _bulkToggleItems = async (
  formData: FormData
): Promise<Result<Checklist>> => {
  try {
    const uuid = formData.get("uuid") as string;
    const completed = formData.get("completed") === "true";
    const itemIdsStr = formData.get("itemIds") as string;
    const completedStatesStr = formData.get("completedStates") as string;
    const actor = await sessionActor(formData.get("username") as string | null);

    if ("error" in actor) {
      return { success: false, error: actor.error };
    }

    const currentUser = actor.username;

    if (!uuid || !itemIdsStr) {
      return { success: false, error: "List uuid and item IDs are required" };
    }

    const itemIds = JSON.parse(itemIdsStr);
    const completedStates = completedStatesStr
      ? JSON.parse(completedStatesStr)
      : null;

    const list = await getListById(uuid, currentUser);
    if (!list) {
      return { success: false, error: "List not found" };
    }

    const canEdit = await canReach(
      list.uuid!,
      ItemTypes.CHECKLIST,
      currentUser,
      PermissionTypes.EDIT
    );

    if (!canEdit) {
      return { success: false, error: "Permission denied" };
    }

    const now = new Date().toISOString();

    const updateAllChildren = (
      items: any[],
      completed: boolean,
      currentUser: string,
      now: string
    ): any[] => {
      return items.map((item) => ({
        ...item,
        completed,
        lastModifiedBy: currentUser,
        lastModifiedAt: now,
        children: item.children
          ? updateAllChildren(item.children, completed, currentUser, now)
          : undefined,
      }));
    };

    const cascade = await listCascades(list);

    const updateParentBasedOnChildren = (parent: any): any => {
      if (!parent || !cascade || (parent.children || []).length < 1) {
        return parent;
      }

      return {
        ...parent,
        completed: areAllItemsCompleted(parent.children),
      };
    };

    const bulkUpdateItems = (
      items: any[],
      itemIds: string[],
      completedStates: boolean[] | null,
      currentUser: string,
      now: string
    ): any[] => {
      return items.map((item) => {
        let updatedItem = { ...item };

        const itemIndex = itemIds.indexOf(item.id);
        if (itemIndex !== -1) {
          const itemCompleted = completedStates
            ? completedStates[itemIndex]
            : completed;
          updatedItem.completed = itemCompleted;
          updatedItem.lastModifiedBy = currentUser;
          updatedItem.lastModifiedAt = now;

          if (itemCompleted && item.children && item.children.length > 0) {
            updatedItem.children = updateAllChildren(
              item.children,
              true,
              currentUser,
              now
            );
          } else if (
            !itemCompleted &&
            item.children &&
            item.children.length > 0
          ) {
            updatedItem.children = updateAllChildren(
              item.children,
              false,
              currentUser,
              now
            );
          }
        }

        if (item.children && item.children.length > 0) {
          updatedItem.children = bulkUpdateItems(
            item.children,
            itemIds,
            completedStates,
            currentUser,
            now
          );
          updatedItem = updateParentBasedOnChildren(updatedItem);
        }

        return updatedItem;
      });
    };

    const updatedList = {
      ...list,
      items: bulkUpdateItems(
        list.items,
        itemIds,
        completedStates,
        currentUser,
        now
      ),
      updatedAt: new Date().toISOString(),
    };

    let filePath: string;

    if (list.isShared) {
      filePath = await diskPath(Modes.CHECKLISTS, currentUser, list);
    } else {
      const userDir = await getUserModeDir(Modes.CHECKLISTS);
      filePath = path.join(
        userDir,
        list.category || UNCATEGORIZED,
        `${list.id}.md`
      );
    }

    await serverWriteFile(filePath, listToMarkdown(updatedList));

    try {
      revalidatePath("/");
    } catch (error) {
      console.warn(
        "Cache revalidation failed, but data was saved successfully:",
        error
      );
    }
    await broadcast({ type: "checklist", action: "updated", entityId: list.uuid, username: currentUser });

    return { success: true, data: updatedList as Checklist };
  } catch (error) {
    console.error("Error bulk toggling items:", error);
    return { success: false, error: "Failed to bulk toggle items" };
  }
};

const _bulkDeleteItems = async (
  formData: FormData
): Promise<Result<Checklist>> => {
  try {
    const uuid = formData.get("uuid") as string;
    const itemIdsStr = formData.get("itemIds") as string;
    const itemIdsToDelete = JSON.parse(itemIdsStr) as string[];
    const actor = await sessionActor(formData.get("username") as string | null);

    if ("error" in actor) {
      return { success: false, error: actor.error };
    }

    const currentUser = actor.username;

    if (!uuid || !itemIdsToDelete || itemIdsToDelete.length === 0) {
      return { success: true };
    }

    const list = await getListById(uuid, currentUser);
    if (!list) {
      return { success: false, error: "List not found" };
    }

    const canEdit = await canReach(
      list.uuid!,
      ItemTypes.CHECKLIST,
      currentUser,
      PermissionTypes.EDIT
    );

    if (!canEdit) {
      return { success: false, error: "Permission denied" };
    }

    const itemIdsSet = new Set(itemIdsToDelete);
    const cascade = await listCascades(list);

    const filterOutItems = (items: any[], itemIds: Set<string>): any[] => {
      return items
        .filter((item) => !itemIds.has(item.id))
        .map((item) => {
          const children = item.children
            ? filterOutItems(item.children, itemIds)
            : undefined;
          const completed = (
            cascade && children && children.length > 0 && areAllItemsCompleted(children)
          ) ? true : item.completed;

          return { ...item, children, completed };
        })
        .filter((item) => item.children?.length > 0 || item.id !== undefined);
    };

    const updatedList = {
      ...list,
      items: filterOutItems(list.items, itemIdsSet),
      updatedAt: new Date().toISOString(),
    };

    let filePath: string;
    if (list.isShared) {
      filePath = await diskPath(Modes.CHECKLISTS, currentUser, list);
    } else {
      const userDir = await getUserModeDir(Modes.CHECKLISTS);
      filePath = path.join(
        userDir,
        list.category || UNCATEGORIZED,
        `${list.id}.md`
      );
    }

    await serverWriteFile(filePath, listToMarkdown(updatedList));

    try {
      revalidatePath("/");
      revalidatePath(`/checklist/${list.uuid}`);
    } catch (error) {
      console.warn(
        "Cache revalidation failed, but data was saved successfully:",
        error
      );
    }

    await broadcast({ type: "checklist", action: "updated", entityId: list.uuid, username: currentUser });

    return { success: true };
  } catch (error) {
    console.error("Error during bulk delete:", error);
    return { success: false, error: "Failed to bulk delete items" };
  }
};

export const createBulkItems = async (formData: FormData) =>
  runQueued(itemLane(Modes.CHECKLISTS, formData.get("uuid") as string), () =>
    _createBulkItems(formData),
  );

export const bulkToggleItems = async (formData: FormData) =>
  runQueued(itemLane(Modes.CHECKLISTS, formData.get("uuid") as string), () =>
    _bulkToggleItems(formData),
  );

export const bulkDeleteItems = async (formData: FormData) =>
  runQueued(itemLane(Modes.CHECKLISTS, formData.get("uuid") as string), () =>
    _bulkDeleteItems(formData),
  );
