import {
  Checklist,
  Note,
  Item,
  ChecklistType,
  KanbanStatus,
  KanbanPriority,
  KanbanReminder,
} from "@/app/_types";

import { ChecklistsTypes, isKanbanType, TaskStatus } from "@/app/_types/enums";
import { parseRecurrenceFromMarkdown } from "@/app/_utils/recurrence-utils";
import { SHARED_WITH_KEY } from "@/app/_consts/sharing";
import { AGENT_SEGMENT } from "@/app/_consts/agents";
import {
  BoardMetaKeys,
  ListMetaKeys,
  extractYamlMetadata,
  LIST_META_KEYS,
  strayMeta,
} from "./yaml-metadata-utils";
import { titleOf } from "./title-utils";

const TAB_AS_SPACES = "    ";
const INDENT_UNIT = 2;
const MAX_LEGACY_INDENT = 3;
export const LEADING_CHECKBOXES = /^\s*(?:-\s*\[[xX ]\]\s*)+/;

const indentWidth = (line: string): number =>
  (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, TAB_AS_SPACES).length;

const smallestIndent = (widths: number[]): number =>
  widths.reduce((min, w) => (w > 0 && (!min || w < min) ? w : min), 0);

export const checklistIndentLevels = (lines: string[]): number[] => {
  const widths = lines.map(indentWidth);
  const smallest = smallestIndent(widths);
  const unit = smallest > MAX_LEGACY_INDENT ? smallest : INDENT_UNIT;
  const stack: { step: number; level: number }[] = [];
  return widths.map((width) => {
    const step = Math.floor(width / unit);
    while (stack.length && stack[stack.length - 1].step >= step) stack.pop();
    const level = stack.length ? stack[stack.length - 1].level + 1 : 0;
    stack.push({ step, level });
    return level;
  });
};

export const parseChecklistContent = (
  rawContent: string,
  id: string,
): {
  title: string;
  items: Item[];
  uuid?: string;
  type?: ChecklistType;
  statuses?: KanbanStatus[];
  tags?: string[];
  sharedWith?: string | string[];
  specNote?: string;
  cascadeParents?: boolean;
  extraMetadata?: Record<string, unknown>;
} => {
  const { metadata, contentWithoutMetadata } = extractYamlMetadata(rawContent);

  const title = titleOf(metadata, contentWithoutMetadata, id);

  const checklistType =
    metadata?.checklistType ||
    (rawContent.includes("<!-- type:task -->")
      ? ChecklistsTypes.TASK
      : ChecklistsTypes.SIMPLE);

  const lines = contentWithoutMetadata.split("\n");
  const itemLines = lines.filter(
    (line) => line.trim().startsWith("- [") || /^\s*- \[/.test(line),
  );
  const indentLevels = checklistIndentLevels(itemLines);

  let globalItemCounter = 0;
  const generateItemId = (level: number): string =>
    `${id}-${level}-${globalItemCounter++}`;

  const buildNestedItems = (
    lines: string[],
    startIndex: number = 0,
    parentLevel: number = 0,
    itemIndex: number = 0,
  ): { items: Item[]; nextIndex: number } => {
    const items: Item[] = [];
    let currentIndex = startIndex;
    let currentItemIndex = itemIndex;

    while (currentIndex < lines.length) {
      const line = lines[currentIndex];

      if (!line.trim()) {
        currentIndex++;
        continue;
      }

      let metadata: Record<string, any> = {};
      if (line.trim().startsWith("<!--")) {
        try {
          const metadataMatch = line.match(/<!--\s*(.*?)\s*-->/);
          if (metadataMatch) {
            metadata = JSON.parse(metadataMatch[1]);
            currentIndex++;
            if (currentIndex >= lines.length) break;
          }
        } catch (e) {
          console.warn("Failed to parse metadata comment:", e);
        }
      }

      const itemLine = lines[currentIndex];
      if (!itemLine.trim().startsWith("- [") && !/^\s*- \[/.test(itemLine)) {
        break;
      }

      const indentLevel = indentLevels[currentIndex];

      if (indentLevel === parentLevel) {
        let cleanLine = itemLine;
        let completed = false;

        const firstCheckboxMatch = itemLine.match(/-\s*\[([xX ])\]/);
        if (firstCheckboxMatch) {
          completed = firstCheckboxMatch[1] !== " ";
          cleanLine = itemLine.replace(LEADING_CHECKBOXES, "").trim();
        }

        let text = cleanLine;

        let item: Item;
        let recurrence = undefined;

        const isTask = isKanbanType(checklistType);

        if (isTask && text.includes(" | ")) {
          const parts = text.split(" | ");
          const itemText = parts[0].replace(/∣/g, "|");
          const metadataParts = parts.slice(1);

          let status: TaskStatus = TaskStatus.TODO;
          let timeEntries: any[] = [];
          let estimatedTime: number | undefined;
          let targetDate: string | undefined;
          let startDate: string | undefined;
          let description: string | undefined;
          let itemMetadata: Record<string, unknown> = {};
          let priority: KanbanPriority | undefined;
          let score: number | undefined;
          let assignee: string | undefined;
          let agent: string | undefined;
          let reminder: KanbanReminder | undefined;

          metadataParts.forEach((meta) => {
            if (meta.startsWith("status:")) {
              status = meta.substring(7) as TaskStatus;
            } else if (meta.startsWith("time:")) {
              const timeValue = meta.substring(5);
              if (timeValue && timeValue !== "0") {
                try {
                  timeEntries = JSON.parse(timeValue);
                } catch {
                  timeEntries = [];
                }
              }
            } else if (meta.startsWith("estimated:")) {
              estimatedTime = parseInt(meta.substring(10));
            } else if (meta.startsWith("target:")) {
              targetDate = meta.substring(7);
            } else if (meta.startsWith("start:")) {
              startDate = meta.substring(6);
            } else if (meta.startsWith("description:")) {
              description = meta.substring(12).replace(/∣/g, "|");
            } else if (meta.startsWith("metadata:")) {
              try {
                itemMetadata = JSON.parse(meta.substring(9)) as Record<
                  string,
                  unknown
                >;
              } catch (e) {
                console.warn("Failed to parse item metadata:", e);
              }
            } else if (meta.startsWith("recurrence:")) {
              recurrence = parseRecurrenceFromMarkdown([meta]);
            } else if (meta.startsWith("priority:")) {
              priority = meta.substring(9) as KanbanPriority;
            } else if (meta.startsWith("score:")) {
              const parsed = parseInt(meta.substring(6), 10);
              if (!Number.isNaN(parsed)) score = parsed;
            } else if (meta.startsWith("assignee:")) {
              assignee = meta.substring(9) || undefined;
            } else if (meta.startsWith(AGENT_SEGMENT)) {
              agent = meta.substring(AGENT_SEGMENT.length).trim() || undefined;
            } else if (meta.startsWith("reminder:")) {
              try {
                reminder = JSON.parse(meta.substring(9)) as KanbanReminder;
              } catch {
                reminder = { datetime: meta.substring(9) };
              }
            }
          });

          item = {
            id: (itemMetadata.id as string) || generateItemId(parentLevel),
            text: itemText,
            completed,
            order: currentItemIndex,
            status,
            timeEntries,
            estimatedTime,
            startDate,
            targetDate,
            description,
            ...itemMetadata,
            ...(recurrence ? { recurrence } : {}),
            ...(priority ? { priority } : {}),
            ...(score !== undefined ? { score } : {}),
            ...(assignee ? { assignee } : {}),
            ...(agent ? { agent } : {}),
            ...(reminder ? { reminder } : {}),
          };
        } else {
          let itemText = text;
          let itemMetadata: Record<string, any> = {};
          let description: string | undefined;

          if (itemText.includes(" | ")) {
            const parts = itemText.split(" | ");
            itemText = parts[0];

            parts.slice(1).forEach((part) => {
              if (part.startsWith("description:")) {
                description = part.substring(12).replace(/∣/g, "|");
              } else if (part.startsWith("metadata:")) {
                try {
                  const parsedMetadata = JSON.parse(part.substring(9));
                  Object.assign(itemMetadata, parsedMetadata);
                } catch (e) {
                  console.warn("Failed to parse simple item metadata:", e);
                }
              }
            });

            recurrence = parseRecurrenceFromMarkdown(parts.slice(1));
          }
          itemText = itemText.replace(/∣/g, "|");

          item = {
            id: itemMetadata.id || generateItemId(parentLevel),
            text: itemText,
            completed,
            order: currentItemIndex,
            description,
            ...metadata,
            ...itemMetadata,
            ...(recurrence ? { recurrence } : {}),
          };
        }

        const nestedResult = buildNestedItems(
          lines,
          currentIndex + 1,
          parentLevel + 1,
          0,
        );
        if (nestedResult.items.length > 0) {
          (item as any).children = nestedResult.items;
        }

        items.push(item);
        currentIndex = nestedResult.nextIndex;
        currentItemIndex++;
      } else if (indentLevel < parentLevel) {
        break;
      } else if (indentLevel === parentLevel + 1) {
        currentIndex++;
      } else if (indentLevel > parentLevel + 1) {
        currentIndex++;
      } else {
        currentIndex++;
      }
    }

    return { items, nextIndex: currentIndex };
  };

  const { items } = buildNestedItems(itemLines, 0, 0, 0);

  const dedupeItemIds = (itemList: Item[], seen: Set<string>): void => {
    itemList.forEach((item) => {
      if (item.id && seen.has(item.id)) {
        item.id = generateItemId(0);
      }
      if (item.id) {
        seen.add(item.id);
      }
      if (item.children && item.children.length > 0) {
        dedupeItemIds(item.children, seen);
      }
    });
  };
  dedupeItemIds(items, new Set<string>());

  let statuses = undefined;
  if (metadata.statuses && Array.isArray(metadata.statuses)) {
    statuses = metadata.statuses;
  }

  const tags = Array.isArray(metadata.tags)
    ? (metadata.tags as string[])
    : undefined;

  return {
    title,
    items,
    uuid: metadata.uuid,
    type: checklistType,
    ...(statuses && { statuses }),
    ...(tags && { tags }),
    ...(metadata[SHARED_WITH_KEY] !== undefined && {
      sharedWith: metadata[SHARED_WITH_KEY] as string | string[],
    }),
    ...(typeof metadata[BoardMetaKeys.SPEC_NOTE] === "string" && {
      specNote: metadata[BoardMetaKeys.SPEC_NOTE] as string,
    }),
    ...(metadata[ListMetaKeys.CASCADE_PARENTS] === false && {
      cascadeParents: false,
    }),
    extraMetadata: strayMeta(metadata, LIST_META_KEYS),
  };
};

export const parseNoteContent = (
  rawContent: string,
  id: string,
): {
  title: string;
  content: string;
  uuid?: string;
  encrypted?: boolean;
  encryptionMethod?: "pgp" | "xchacha";
  tags?: string[];
  sharedWith?: string | string[];
  extraMetadata?: Record<string, unknown>;
} => {
  const { metadata, contentWithoutMetadata } = extractYamlMetadata(rawContent);

  const tags = Array.isArray(metadata.tags) ? metadata.tags : undefined;

  return {
    title: titleOf(metadata, contentWithoutMetadata, id),
    content: contentWithoutMetadata,
    uuid: metadata.uuid,
    encrypted: metadata.encrypted || false,
    encryptionMethod: metadata.encryptionMethod,
    tags,
    ...(metadata[SHARED_WITH_KEY] !== undefined && {
      sharedWith: metadata[SHARED_WITH_KEY] as string | string[],
    }),
    extraMetadata: strayMeta(metadata),
  };
};
