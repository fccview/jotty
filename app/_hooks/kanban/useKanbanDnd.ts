"use client";

import { useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import { dropItem } from "@/app/_server/actions/checklist-item";
import { Checklist, Item } from "@/app/_types";
import { DropResult } from "@/app/_types/dnd";
import {
  applyDrop,
  getColumnItems,
  visToColIndex,
} from "@/app/_utils/kanban/board-utils";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { useToast } from "@/app/_providers/ToastProvider";

interface UseKanbanDndArgs {
  checklist: Checklist;
  setChecklist: (checklist: Checklist) => void;
  onUpdate: (checklist: Checklist) => void;
  visibleFor: (status: string) => Item[];
  fallbackMove: (itemId: string, status: string) => Promise<void>;
}

export const useKanbanDnd = ({
  checklist,
  setChecklist,
  onUpdate,
  visibleFor,
  fallbackMove,
}: UseKanbanDndArgs) => {
  const t = useTranslations();
  const { showToast } = useToast();
  const { user } = useAppMode();
  const pendingMoves = useRef(0);
  const savedChecklist = useRef(checklist);

  const commitMove = useCallback(
    async (itemId: string, targetListId: string, colIndex: number) => {
      if (!checklist.uuid) {
        console.warn("checklist has no uuid, falling back to status update");
        await fallbackMove(itemId, targetListId);
        return;
      }

      if (pendingMoves.current === 0) savedChecklist.current = checklist;
      pendingMoves.current += 1;
      const now = new Date().toISOString();
      const optimistic = applyDrop(
        checklist,
        itemId,
        targetListId,
        colIndex,
        user?.username || "",
        now,
      );
      setChecklist(optimistic);
      onUpdate(optimistic);

      const formData = new FormData();
      formData.append("uuid", checklist.uuid);
      formData.append("itemId", itemId);
      formData.append("targetStatus", targetListId);
      formData.append("targetIndex", String(colIndex));

      let response: Awaited<ReturnType<typeof dropItem>>;
      try {
        response = await dropItem(formData);
      } catch (error) {
        console.error("dropItem threw:", error);
        response = { success: false, error: "drop failed" };
      }

      pendingMoves.current -= 1;

      if (response.success && response.data) {
        savedChecklist.current = response.data;
        setChecklist(response.data);
        onUpdate(response.data);
        return;
      }

      console.error("dropItem failed:", response.error);
      setChecklist(savedChecklist.current);
      onUpdate(savedChecklist.current);
      showToast({
        type: "error",
        title: t("common.error"),
        message: t("kanban.moveFailed"),
      });
    },
    [checklist, setChecklist, onUpdate, fallbackMove, user?.username, showToast, t],
  );

  const handleDrop = useCallback(
    async ({ itemId, targetListId, targetIndex }: DropResult) => {
      const visible = visibleFor(targetListId).filter(
        (item) => item.id !== itemId,
      );
      const column = getColumnItems(
        checklist.items,
        targetListId,
        checklist.statuses,
      ).filter((item) => item.id !== itemId);

      await commitMove(
        itemId,
        targetListId,
        visToColIndex(visible, column, targetIndex),
      );
    },
    [checklist, visibleFor, commitMove],
  );

  const moveToTop = useCallback(
    (itemId: string, statusId: string) => commitMove(itemId, statusId, 0),
    [commitMove],
  );

  return { handleDrop, moveToTop };
};
