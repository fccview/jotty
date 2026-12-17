import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockRevalidatePath, resetAllMocks, createFormData } from "../setup";
import { INVALID_AGENT } from "@/app/_consts/agents";
import { RECURRENCE_PRESETS, RECURRENCE_REFUSED, createRecurrenceFromPreset } from "@/app/_utils/recurrence-utils";

const mockGetUserModeDir = vi.fn();
const mockEnsureDir = vi.fn();
const mockServerWriteFile = vi.fn();
const mockGetUsername = vi.fn();
const mockGetCurrentUser = vi.fn();
const mockFindUserRecord = vi.fn();
const mockIsAdmin = vi.fn();
const mockCanReach = vi.fn();
const mockUsersWithAccess = vi.fn();
const mockDiskPath = vi.fn();
const mockGetUserChecklists = vi.fn();
const mockGetListById = vi.fn();
const mockGetAllLists = vi.fn();
const mockAreAllItemsCompleted = vi.fn();
const mockListToMarkdown = vi.fn().mockReturnValue("# Test List\n- [ ] Item");
const mockGetSettings = vi.fn();

vi.mock("@/app/_server/actions/config", () => ({
  getSettings: (...args: any[]) => mockGetSettings(...args),
}));

vi.mock("@/app/_server/actions/file", () => ({
  getUserModeDir: (...args: any[]) => mockGetUserModeDir(...args),
  ensureDir: (...args: any[]) => mockEnsureDir(...args),
  serverWriteFile: (...args: any[]) => mockServerWriteFile(...args),
}));

vi.mock("@/app/_server/actions/users", () => ({
  getUsername: (...args: any[]) => mockGetUsername(...args),
  getCurrentUser: (...args: any[]) => mockGetCurrentUser(...args),
  isAdmin: (...args: any[]) => mockIsAdmin(...args),
}));

vi.mock("@/app/_server/actions/users/records", () => ({
  findUserRecord: (...args: any[]) => mockFindUserRecord(...args),
}));

vi.mock("@/app/_server/actions/share/queries", () => ({
  canReach: (...args: any[]) => mockCanReach(...args),
  reachableFile: async (...args: any[]) =>
    (await mockCanReach(...args)) ? mockDiskPath(...args) : null,
  usersWithAccess: (...args: any[]) => mockUsersWithAccess(...args),
}));

vi.mock("@/app/_server/actions/share/target", () => ({
  diskPath: (...args: any[]) => mockDiskPath(...args),
}));

vi.mock("@/app/_server/actions/checklist/queries", () => ({
  getUserChecklists: (...args: any[]) => mockGetUserChecklists(...args),
  getListById: (...args: any[]) => mockGetListById(...args),
  getAllLists: (...args: any[]) => mockGetAllLists(...args),
}));

vi.mock("@/app/_utils/checklist-utils", async () => ({
  listToMarkdown: (...args: any[]) => mockListToMarkdown(...args),
  areAllItemsCompleted: (...args: any[]) => mockAreAllItemsCompleted(...args),
  cascades: (
    await vi.importActual<typeof import("@/app/_utils/checklist-utils")>(
      "@/app/_utils/checklist-utils",
    )
  ).cascades,
}));

import {
  updateItem,
  createItem,
  deleteItem,
  updateItemStatus,
  createBulkItems,
  createSubItem,
  reorderItems,
  bulkToggleItems,
  bulkDeleteItems,
} from "@/app/_server/actions/checklist-item";
import { editItem } from "@/app/_server/actions/checklist-item/editor";

const mockChecklist = {
  id: "test-list",
  uuid: "test-uuid-123",
  title: "Test List",
  category: "TestCategory",
  owner: "testuser",
  type: "simple" as const,
  items: [
    { id: "item-1", text: "First item", completed: false, order: 0 },
    { id: "item-2", text: "Second item", completed: true, order: 1 },
    { id: "item-3", text: "Third item", completed: false, order: 2 },
  ],
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

const mockTaskChecklist = {
  ...mockChecklist,
  type: "task" as const,
  statuses: [
    { id: "todo", label: "To Do", color: "gray", order: 0 },
    { id: "in-progress", label: "In Progress", color: "blue", order: 1 },
    { id: "completed", label: "Completed", color: "green", order: 2 },
  ],
  items: [
    {
      id: "task-1",
      text: "Task 1",
      completed: false,
      order: 0,
      status: "todo",
    },
    {
      id: "task-2",
      text: "Task 2",
      completed: false,
      order: 1,
      status: "in-progress",
    },
    {
      id: "task-3",
      text: "Task 3",
      completed: true,
      order: 2,
      status: "completed",
    },
  ],
};

describe("Checklist Item Actions - Comprehensive Tests", () => {
  beforeEach(() => {
    resetAllMocks();
    mockGetUserModeDir.mockResolvedValue("/data/checklists/testuser");
    mockEnsureDir.mockResolvedValue(undefined);
    mockServerWriteFile.mockResolvedValue(undefined);
    mockGetUsername.mockResolvedValue("testuser");
    mockGetCurrentUser.mockResolvedValue({ username: "testuser" });
    mockFindUserRecord.mockResolvedValue(null);
    mockIsAdmin.mockResolvedValue(false);
    mockCanReach.mockResolvedValue(true);
    mockUsersWithAccess.mockResolvedValue([]);
    mockDiskPath.mockResolvedValue(
      "/data/checklists/testuser/TestCategory/test-list.md",
    );
    mockGetUserChecklists.mockResolvedValue({
      success: true,
      data: [structuredClone(mockChecklist)],
    });
    mockGetListById.mockResolvedValue(structuredClone(mockChecklist));
    mockGetAllLists.mockResolvedValue({
      success: true,
      data: [structuredClone(mockChecklist)],
    });
  });

  describe("updateItem", () => {
    it("should update item text", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        completed: "false",
        text: "Updated item text",
        category: "TestCategory",
      });

      const result = await updateItem(mockChecklist, formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should mark item as completed", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        completed: "true",
        category: "TestCategory",
      });

      const result = await updateItem(mockChecklist, formData);

      expect(result.success).toBe(true);
      const updatedItem = result.data?.items.find(
        (i: any) => i.id === "item-1",
      );
      expect(updatedItem?.completed).toBe(true);
    });

    it("should update item description", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        completed: "false",
        description: "New description",
        category: "TestCategory",
      });

      const result = await updateItem(mockChecklist, formData);

      expect(result.success).toBe(true);
    });

    it("swaps a human assignee for an agent in one write", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        assignee: "",
        agent: " Parser-Bot ",
      });

      const result = await updateItem(mockChecklist, formData);
      const updatedItem = result.data?.items.find((i: any) => i.id === "item-1");

      expect(result.success).toBe(true);
      expect(updatedItem?.agent).toBe("parser-bot");
      expect(updatedItem?.assignee).toBeUndefined();
      expect(mockServerWriteFile).toHaveBeenCalledOnce();
    });

    it("refuses an agent name that could break the card line", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        agent: "bad | agent:x",
      });

      const result = await updateItem(mockChecklist, formData);

      expect(result).toEqual({ success: false, error: INVALID_AGENT });
      expect(mockServerWriteFile).not.toHaveBeenCalled();
    });

    it("should return error when permission denied", async () => {
      mockCanReach.mockResolvedValue(false);

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        completed: "false",
        category: "TestCategory",
      });

      const result = await updateItem(mockChecklist, formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Failed to update item");
    });

    it("should skip revalidation when flag is set", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        completed: "true",
        category: "TestCategory",
      });

      await updateItem(mockChecklist, formData, "testuser", true);

      expect(mockRevalidatePath).not.toHaveBeenCalled();
    });

    it("should update child items when parent is completed", async () => {
      const checklistWithChildren = {
        ...mockChecklist,
        items: [
          {
            id: "parent-1",
            text: "Parent item",
            completed: false,
            order: 0,
            children: [
              { id: "child-1", text: "Child 1", completed: false, order: 0 },
              { id: "child-2", text: "Child 2", completed: false, order: 1 },
            ],
          },
        ],
      };

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "parent-1",
        completed: "true",
        category: "TestCategory",
      });

      const result = await updateItem(checklistWithChildren, formData);

      expect(result.success).toBe(true);
    });

    it("should update due date for task items", async () => {
      mockGetListById.mockResolvedValue(mockTaskChecklist);

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "task-1",
        completed: "false",
        dueDate: "2024-12-31",
        category: "TestCategory",
      });

      const result = await updateItem(mockTaskChecklist, formData);

      expect(result.success).toBe(true);
    });
  });

  describe("createItem", () => {
    it("should create a new item", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New item",
        category: "TestCategory",
      });

      const result = await createItem(mockChecklist, formData);

      expect(result.success).toBe(true);
      expect(result.data?.text).toBe("New item");
      expect(result.data?.completed).toBe(false);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should create item with description", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New item with desc",
        description: "Item description",
        category: "TestCategory",
      });

      const result = await createItem(mockChecklist, formData);

      expect(result.success).toBe(true);
      expect(result.data?.description).toBe("Item description");
    });

    it("saves every repeat the web app offers", async () => {
      const presets = Object.values(RECURRENCE_PRESETS).filter((preset) => preset.value);

      for (const preset of presets) {
        const recurrence = createRecurrenceFromPreset(preset.value, new Date("2030-01-07T00:00:00Z"));
        const formData = createFormData({
          uuid: "test-uuid-123",
          text: `Repeats ${preset.label}`,
          recurrence: JSON.stringify(recurrence),
        });

        const result = await createItem(mockChecklist, formData);

        expect(result.success, preset.label).toBe(true);
        expect(result.data?.recurrence, preset.label).toMatchObject({ rrule: preset.value, dtstart: recurrence!.dtstart });
        expect(result.data?.recurrence?.nextDue, preset.label).toBeDefined();
      }
    });

    it("refuses a repeat the app can't schedule instead of saving it", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "Every second",
        recurrence: JSON.stringify({ rrule: "FREQ=SECONDLY", dtstart: "1970-01-01T00:00:00Z" }),
      });

      const result = await createItem(mockChecklist, formData);

      expect(result).toMatchObject({ success: false, error: RECURRENCE_REFUSED });
      expect(mockServerWriteFile).not.toHaveBeenCalled();
    });

    it("should return error when permission denied", async () => {
      mockCanReach.mockResolvedValue(false);

      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New item",
        category: "TestCategory",
      });

      const result = await createItem(mockChecklist, formData);

      expect(result.success).toBe(false);
    });

    it("should create task item with status for task checklists", async () => {
      const taskChecklist = { ...mockChecklist, type: "task" as const };
      mockGetListById.mockResolvedValue(taskChecklist);

      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New task",
        category: "TestCategory",
      });

      const result = await createItem(taskChecklist, formData);

      expect(result.success).toBe(true);
      expect(result.data?.status).toBeDefined();
    });

    it("should create item with custom status for task checklists", async () => {
      mockGetListById.mockResolvedValue(mockTaskChecklist);

      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New task in progress",
        status: "in-progress",
        category: "TestCategory",
      });

      const result = await createItem(mockTaskChecklist, formData);

      expect(result.success).toBe(true);
    });

    it("should create item with due date", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "Task with deadline",
        dueDate: "2024-12-25",
        category: "TestCategory",
      });

      const result = await createItem(mockChecklist, formData);

      expect(result.success).toBe(true);
    });

    it("should prepend new item (order 0) by default", async () => {
      mockFindUserRecord.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New top item",
        category: "TestCategory",
      });

      const result = await createItem(mockChecklist, formData);

      expect(result.success).toBe(true);
      expect(result.data?.order).toBe(0);

      const writtenList = mockListToMarkdown.mock.calls.at(-1)?.[0];
      expect(writtenList.items[0].id).toBe(result.data?.id);
      expect(writtenList.items[0].order).toBe(0);
      expect(writtenList.items[1].order).toBe(1);
    });

    it("should append new item at the end when newItemInsertion is 'bottom'", async () => {
      mockFindUserRecord.mockResolvedValue({
        username: "testuser",
        newItemInsertion: "bottom",
      });

      const formData = createFormData({
        uuid: "test-uuid-123",
        text: "New bottom item",
        category: "TestCategory",
      });

      const result = await createItem(mockChecklist, formData);

      expect(result.success).toBe(true);
      expect(result.data?.order).toBe(3);

      const writtenList = mockListToMarkdown.mock.calls.at(-1)?.[0];
      expect(writtenList.items.at(-1).id).toBe(result.data?.id);
      expect(writtenList.items.at(-1).order).toBe(3);
      expect(writtenList.items[0].order).toBe(0);
      expect(writtenList.items[1].order).toBe(1);
      expect(writtenList.items[2].order).toBe(2);
    });
  });

  describe("deleteItem", () => {
    it("should delete an item", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "item-1",
        category: "TestCategory",
      });

      const result = await deleteItem(formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should return success when item does not exist", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "nonexistent-item",
        category: "TestCategory",
      });

      const result = await deleteItem(formData);

      expect(result.success).toBe(true);
    });

    it("should handle list not found", async () => {
      mockGetListById.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "nonexistent-list",
        itemId: "item-1",
      });

      const result = await deleteItem(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Failed to delete item");
    });

    it("should delete item with children recursively", async () => {
      const checklistWithChildren = {
        ...mockChecklist,
        items: [
          {
            id: "parent-1",
            text: "Parent",
            completed: false,
            order: 0,
            children: [
              { id: "child-1", text: "Child", completed: false, order: 0 },
            ],
          },
        ],
      };
      mockGetUserChecklists.mockResolvedValue({
        success: true,
        data: [checklistWithChildren],
      });

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "parent-1",
        category: "TestCategory",
      });

      const result = await deleteItem(formData);

      expect(result.success).toBe(true);
    });
  });

  describe("updateItemStatus (Task/Kanban)", () => {
    beforeEach(() => {
      mockGetListById.mockResolvedValue(mockTaskChecklist);
      mockGetUserChecklists.mockResolvedValue({
        success: true,
        data: [mockTaskChecklist],
      });
    });

    it("should return error when uuid or itemId missing", async () => {
      const formData = createFormData({
        status: "in-progress",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("List uuid and item ID are required");
    });

    it("should return error when neither status nor timeEntries provided", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "task-1",
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "Either status or timeEntries must be provided",
      );
    });

    it("should update item status", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "task-1",
        status: "in-progress",
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should update to completed status and mark item completed", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "task-1",
        status: "completed",
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(true);
    });

    it("should return error when permission denied", async () => {
      mockCanReach.mockResolvedValue(false);

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "task-1",
        status: "in-progress",
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Permission denied");
    });

    it("should return error when list not found", async () => {
      mockGetListById.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "nonexistent-list",
        itemId: "task-1",
        status: "in-progress",
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("List not found");
    });

    it("should update time entries for task tracking", async () => {
      const timeEntries = [
        {
          start: "2024-01-01T09:00:00Z",
          end: "2024-01-01T12:00:00Z",
          duration: 10800000,
        },
      ];

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "task-1",
        timeEntries: JSON.stringify(timeEntries),
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(true);
    });

    it("should update child items when parent status changes", async () => {
      const taskWithChildren = {
        ...mockTaskChecklist,
        items: [
          {
            id: "parent-task",
            text: "Parent task",
            completed: false,
            order: 0,
            status: "todo",
            children: [
              {
                id: "child-task",
                text: "Child task",
                completed: false,
                order: 0,
                status: "todo",
              },
            ],
          },
        ],
      };
      mockGetListById.mockResolvedValue(taskWithChildren);

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemId: "parent-task",
        status: "completed",
        category: "TestCategory",
      });

      const result = await updateItemStatus(formData);

      expect(result.success).toBe(true);
    });
  });

  describe("createBulkItems", () => {
    it("should create multiple items from text", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "Item 1\nItem 2\nItem 3",
        category: "TestCategory",
      });

      const result = await createBulkItems(formData);

      expect(result.success).toBe(true);
      expect(result.data?.items.length).toBeGreaterThan(
        mockChecklist.items.length,
      );
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should filter empty lines", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "Item 1\n\n\nItem 2",
        category: "TestCategory",
      });

      const result = await createBulkItems(formData);

      expect(result.success).toBe(true);
    });

    it("should handle list not found", async () => {
      mockGetListById.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "nonexistent-list",
        itemsText: "Item 1",
      });

      const result = await createBulkItems(formData);

      expect(result.success).toBe(false);
    });

    it("completes cards dropped into a first column that auto-completes", async () => {
      mockGetListById.mockResolvedValue({
        ...mockTaskChecklist,
        statuses: [
          { id: "shipped", label: "Shipped", order: 0, autoComplete: true },
          { id: "todo", label: "To Do", order: 1 },
        ],
      });

      const result = await createBulkItems(createFormData({ uuid: "test-uuid-123", itemsText: "Alpha\nBeta" }));

      expect(result.success).toBe(true);
      expect(
        result.data?.items.filter((item) => item.status === "shipped").map((item) => [item.text, item.completed]),
      ).toEqual([
        ["Alpha", true],
        ["Beta", true],
      ]);
    });

    it("should trim whitespace from items", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "  Item with spaces  \n  Another item  ",
        category: "TestCategory",
      });

      const result = await createBulkItems(formData);

      expect(result.success).toBe(true);
    });

    it("should prepend items in entered order by default", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "Alpha\nBeta",
      });

      const result = await createBulkItems(formData);

      expect(result.success).toBe(true);
      expect(
        result.data?.items.map((item) => [item.text, item.order]),
      ).toEqual([
        ["Alpha", 0],
        ["Beta", 1],
        ["First item", 2],
        ["Second item", 3],
        ["Third item", 4],
      ]);
    });

    it("should append items in entered order when newItemInsertion is 'bottom'", async () => {
      mockFindUserRecord.mockResolvedValue({
        username: "testuser",
        newItemInsertion: "bottom",
      });

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "Alpha\nBeta",
      });

      const result = await createBulkItems(formData);

      expect(result.success).toBe(true);
      expect(
        result.data?.items.map((item) => [item.text, item.order]),
      ).toEqual([
        ["First item", 0],
        ["Second item", 1],
        ["Third item", 2],
        ["Alpha", 3],
        ["Beta", 4],
      ]);
      expect(mockFindUserRecord).toHaveBeenCalledWith("testuser");
    });

    it("should put bulk cards in the board's first column", async () => {
      mockGetListById.mockResolvedValue({
        ...mockTaskChecklist,
        statuses: [
          { id: "doing", label: "Doing", color: "blue", order: 1 },
          { id: "backlog", label: "Backlog", color: "gray", order: 0 },
        ],
      });

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "Alpha\nBeta",
      });

      const result = await createBulkItems(formData);
      const added = result.data?.items.filter((item) => ["Alpha", "Beta"].includes(item.text));

      expect(result.success).toBe(true);
      expect(added?.map((item) => item.status)).toEqual(["backlog", "backlog"]);
    });

    it("should not write NaN orders when older items have no order", async () => {
      mockGetListById.mockResolvedValue({
        ...mockChecklist,
        items: [{ id: "old", text: "Old item", completed: false }],
      });

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemsText: "Alpha",
      });

      const result = await createBulkItems(formData);

      expect(result.data?.items.map((item) => [item.text, item.order])).toEqual([
        ["Alpha", 0],
        ["Old item", 1],
      ]);
    });
  });

  describe("bulkToggleItems", () => {
    it("should toggle multiple items completed state", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemIds: JSON.stringify(["item-1", "item-3"]),
        category: "TestCategory",
      });

      const result = await bulkToggleItems(formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should toggle all items when no specific ids provided", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemIds: JSON.stringify([]),
        toggleAll: "true",
        category: "TestCategory",
      });

      const result = await bulkToggleItems(formData);

      expect(result.success).toBe(true);
    });

    it("should handle list not found gracefully", async () => {
      mockGetListById.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "nonexistent",
        itemIds: JSON.stringify(["item-1"]),
        category: "TestCategory",
      });

      const result = await bulkToggleItems(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("List not found");
    });
  });

  describe("bulkDeleteItems", () => {
    it("should delete multiple items", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemIds: JSON.stringify(["item-1", "item-2"]),
        category: "TestCategory",
      });

      const result = await bulkDeleteItems(formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should handle missing uuid by returning no-op", async () => {
      const formData = createFormData({
        itemIds: JSON.stringify(["item-1"]),
        category: "TestCategory",
      });

      const result = await bulkDeleteItems(formData);

      expect(result.success).toBe(true);
    });

    it("should succeed with empty itemIds (no-op)", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        itemIds: JSON.stringify([]),
        category: "TestCategory",
      });

      const result = await bulkDeleteItems(formData);

      expect(result.success).toBe(true);
    });

    it("should delete items and their children", async () => {
      const checklistWithChildren = {
        ...mockChecklist,
        items: [
          {
            id: "parent-1",
            text: "Parent",
            completed: false,
            order: 0,
            children: [
              { id: "child-1", text: "Child", completed: false, order: 0 },
            ],
          },
          { id: "item-2", text: "Standalone", completed: false, order: 1 },
        ],
      };
      mockGetUserChecklists.mockResolvedValue({
        success: true,
        data: [checklistWithChildren],
      });

      const formData = createFormData({
        uuid: "test-uuid-123",
        itemIds: JSON.stringify(["parent-1"]),
        category: "TestCategory",
      });

      const result = await bulkDeleteItems(formData);

      expect(result.success).toBe(true);
    });
  });

  describe("reorderItems", () => {
    it("should reorder items within same level", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        activeItemId: "item-3",
        overItemId: "item-1",
        category: "TestCategory",
      });

      const result = await reorderItems(formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should move item to different position", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        activeItemId: "item-1",
        overItemId: "item-3",
        category: "TestCategory",
      });

      const result = await reorderItems(formData);

      expect(result.success).toBe(true);
    });

    it("should return error when list not found", async () => {
      mockGetListById.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "nonexistent",
        itemId: "item-1",
        targetId: "item-2",
        position: "before",
        category: "TestCategory",
      });

      const result = await reorderItems(formData);

      expect(result.success).toBe(false);
    });

    it("should return generic error when permission denied", async () => {
      mockCanReach.mockResolvedValue(false);

      const formData = createFormData({
        uuid: "test-uuid-123",
        activeItemId: "item-1",
        overItemId: "item-2",
        category: "TestCategory",
      });

      const result = await reorderItems(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Failed to reorder items");
    });

    it("should prevent moving item under its own descendant", async () => {
      const checklistWithHierarchy = {
        ...mockChecklist,
        items: [
          {
            id: "parent-1",
            text: "Parent",
            completed: false,
            order: 0,
            children: [
              { id: "child-1", text: "Child", completed: false, order: 0 },
            ],
          },
        ],
      };
      mockGetListById.mockResolvedValue(checklistWithHierarchy);

      const formData = createFormData({
        uuid: "test-uuid-123",
        activeItemId: "parent-1",
        overItemId: "child-1",
        isDropInto: "true",
        category: "TestCategory",
      });

      const result = await reorderItems(formData);

      expect(result.success).toBe(true);
    });
  });

  describe("cascadeParents", () => {
    const _groceries = (parentDone = false) => ({
      ...mockChecklist,
      items: [
        {
          id: "lasagne",
          text: "Lasagne",
          completed: parentDone,
          order: 0,
          children: [
            { id: "pasta", text: "Pasta", completed: true, order: 0 },
            { id: "ricotta", text: "Ricotta", completed: parentDone, order: 1 },
          ],
        },
      ],
    });

    const _lasagne = (result: any) =>
      result.data?.items.find((i: any) => i.id === "lasagne");

    const _child = (result: any, id: string) =>
      _lasagne(result)?.children?.find((c: any) => c.id === id);

    const _noCascade = () =>
      mockGetSettings.mockResolvedValue({ cascadeParents: "no" });

    beforeEach(() => {
      mockAreAllItemsCompleted.mockReturnValue(true);
      mockGetSettings.mockResolvedValue({});
    });

    it("ticks the parent once every sub-item is done by default", async () => {
      mockGetListById.mockResolvedValue(_groceries());

      const result = await updateItem(
        mockChecklist,
        createFormData({ itemId: "ricotta", completed: "true" }),
      );

      expect(_lasagne(result)?.completed).toBe(true);
    });

    it("leaves the parent open when the instance stops cascading", async () => {
      _noCascade();
      mockGetListById.mockResolvedValue(_groceries());

      const result = await updateItem(
        mockChecklist,
        createFormData({ itemId: "ricotta", completed: "true" }),
      );

      expect(_lasagne(result)?.completed).toBe(false);
      expect(_child(result, "ricotta")?.completed).toBe(true);
    });

    it("leaves the parent open on a bulk toggle when the instance stops cascading", async () => {
      _noCascade();
      mockGetListById.mockResolvedValue(_groceries());

      const result = await bulkToggleItems(
        createFormData({
          uuid: "test-uuid-123",
          completed: "true",
          itemIds: JSON.stringify(["ricotta"]),
        }),
      );

      expect(_lasagne(result)?.completed).toBe(false);
      expect(_child(result, "ricotta")?.completed).toBe(true);
    });

    it("keeps a ticked parent ticked when a sub-item is added", async () => {
      _noCascade();
      mockGetListById.mockResolvedValue(_groceries(true));

      const result = await createSubItem(
        createFormData({ uuid: "test-uuid-123", parentId: "lasagne", text: "Basil" }),
      );

      expect(_lasagne(result)?.completed).toBe(true);
      expect(_lasagne(result)?.children).toHaveLength(3);
      expect(
        _lasagne(result)?.children.find((c: any) => c.text === "Basil")?.completed,
      ).toBe(false);
    });

    it("leaves the parent open when its last open sub-item is deleted", async () => {
      _noCascade();
      mockGetListById.mockResolvedValue(_groceries());

      const result = await deleteItem(
        createFormData({ uuid: "test-uuid-123", itemId: "ricotta" }),
      );

      expect(_lasagne(result)?.completed).toBe(false);
      expect(_lasagne(result)?.children.map((c: any) => c.id)).toEqual(["pasta"]);
    });
  });

  describe("createSubItem", () => {
    it("should create a sub-item under parent", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        parentId: "item-1",
        text: "Sub item",
        category: "TestCategory",
      });

      const result = await createSubItem(formData);

      expect(result.success).toBe(true);
      expect(mockServerWriteFile).toHaveBeenCalled();
    });

    it("should return error when parent not found", async () => {
      const formData = createFormData({
        uuid: "test-uuid-123",
        parentId: "nonexistent-parent",
        text: "Sub item",
        category: "TestCategory",
      });

      const result = await createSubItem(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Failed to create sub-item");
    });

    it("should handle list not found", async () => {
      mockGetListById.mockResolvedValue(null);

      const formData = createFormData({
        uuid: "nonexistent-list",
        parentId: "item-1",
        text: "Sub item",
      });

      const result = await createSubItem(formData);

      expect(result.success).toBe(false);
    });

    it("should create sub-item with proper order", async () => {
      const checklistWithChildren = {
        ...mockChecklist,
        items: [
          {
            id: "parent-1",
            text: "Parent",
            completed: false,
            order: 0,
            children: [
              {
                id: "existing-child",
                text: "Existing",
                completed: false,
                order: 0,
              },
            ],
          },
        ],
      };
      mockGetListById.mockResolvedValue(checklistWithChildren);

      const formData = createFormData({
        uuid: "test-uuid-123",
        parentId: "parent-1",
        text: "New sub item",
        category: "TestCategory",
      });

      const result = await createSubItem(formData);

      expect(result.success).toBe(true);
    });
  });

  describe('Sharing Permissions - Checklist Item Operations', () => {
    const sharedChecklist = {
      ...mockChecklist,
      owner: 'owner-user',
    };

    beforeEach(() => {
      mockGetCurrentUser.mockResolvedValue({ username: 'shared-user' });
      mockGetUsername.mockResolvedValue('shared-user');
      mockGetListById.mockResolvedValue(sharedChecklist);
      mockGetUserChecklists.mockResolvedValue({
        success: true,
        data: [sharedChecklist],
      });
    });

    describe('updateItem - Shared Access', () => {
      it('should allow checking/unchecking items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          completed: 'true',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
        expect(mockCanReach).toHaveBeenCalled();
      });

      it('should deny checking items with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          completed: 'true',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(false);
        expect(result.error).toBe('Failed to update item');
      });

      it('should allow renaming items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          text: 'Renamed item',
          completed: 'false',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
      });

      it('should deny renaming items with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          text: 'Renamed item',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(false);
      });

      it('should allow updating item description with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          description: 'Updated description',
          completed: 'false',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
      });

      it('should allow updating due date with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          dueDate: '2024-12-31',
          completed: 'false',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
      });

      it('should allow toggling parent item with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);
        const checklistWithChildren = {
          ...sharedChecklist,
          items: [
            {
              id: 'parent-1',
              text: 'Parent',
              completed: false,
              order: 0,
              children: [
                { id: 'child-1', text: 'Child 1', completed: false, order: 0 },
                { id: 'child-2', text: 'Child 2', completed: false, order: 1 },
              ],
            },
          ],
        };

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'parent-1',
          completed: 'true',
          category: 'TestCategory',
        });

        const result = await updateItem(checklistWithChildren, formData, 'shared-user');

        expect(result.success).toBe(true);
      });
    });

    describe('createItem - Shared Access', () => {
      it('should allow creating items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          text: 'New shared item',
          category: 'TestCategory',
        });

        const result = await createItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
        expect(result.data?.text).toBe('New shared item');
      });

      it('should deny creating items with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          text: 'New item',
          category: 'TestCategory',
        });

        const result = await createItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(false);
      });

      it('should allow creating items with description with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          text: 'Item with desc',
          description: 'Description text',
          category: 'TestCategory',
        });

        const result = await createItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
      });
    });

    describe('deleteItem - Shared Access', () => {
      it('should allow deleting items with delete permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          category: 'TestCategory',
        });

        const result = await deleteItem(formData);

        expect(result.success).toBe(true);
      });

      it('should deny deleting items without delete permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          category: 'TestCategory',
        });

        const result = await deleteItem(formData);

        expect(result.success).toBe(false);
      });

      it('should check delete permission specifically', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          category: 'TestCategory',
        });

        await deleteItem(formData);

        expect(mockCanReach).toHaveBeenCalled();
      });
    });

    describe('updateItemStatus - Shared Access (Task Items)', () => {
      beforeEach(() => {
        const sharedTaskChecklist = {
          ...mockTaskChecklist,
          owner: 'owner-user',
        };
        mockGetListById.mockResolvedValue(sharedTaskChecklist);
        mockGetUserChecklists.mockResolvedValue({
          success: true,
          data: [sharedTaskChecklist],
        });
      });

      it('should allow updating status with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'task-1',
          status: 'in-progress',
          category: 'TestCategory',
        });

        const result = await updateItemStatus(formData);

        expect(result.success).toBe(true);
      });

      it('should deny updating status with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'task-1',
          status: 'in-progress',
          category: 'TestCategory',
        });

        const result = await updateItemStatus(formData);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Permission denied');
      });

      it('should allow updating time entries with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'task-1',
          timeEntries: JSON.stringify([
            { start: '2024-01-01T09:00:00Z', end: '2024-01-01T10:00:00Z', duration: 3600000 },
          ]),
          category: 'TestCategory',
        });

        const result = await updateItemStatus(formData);

        expect(result.success).toBe(true);
      });

      it('should deny updating time entries without edit permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'task-1',
          timeEntries: JSON.stringify([
            { start: '2024-01-01T09:00:00Z', end: '2024-01-01T10:00:00Z', duration: 3600000 },
          ]),
          category: 'TestCategory',
        });

        const result = await updateItemStatus(formData);

        expect(result.success).toBe(false);
      });
    });

    describe('createBulkItems - Shared Access', () => {
      it('should allow bulk creating items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemsText: 'Item 1\nItem 2\nItem 3',
          category: 'TestCategory',
        });

        const result = await createBulkItems(formData);

        expect(result.success).toBe(true);
      });

      it('should deny bulk creating items with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemsText: 'Item 1\nItem 2',
          category: 'TestCategory',
        });

        const result = await createBulkItems(formData);

        expect(result.success).toBe(false);
      });
    });

    describe('bulkToggleItems - Shared Access', () => {
      it('should allow bulk toggling with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemIds: JSON.stringify(['item-1', 'item-2']),
          category: 'TestCategory',
        });

        const result = await bulkToggleItems(formData);

        expect(result.success).toBe(true);
      });

      it('should deny bulk toggling with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemIds: JSON.stringify(['item-1', 'item-2']),
          category: 'TestCategory',
        });

        const result = await bulkToggleItems(formData);

        expect(result.success).toBe(false);
      });

      it('should allow toggling all items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemIds: JSON.stringify([]),
          toggleAll: 'true',
          category: 'TestCategory',
        });

        const result = await bulkToggleItems(formData);

        expect(result.success).toBe(true);
      });
    });

    describe('bulkDeleteItems - Shared Access', () => {
      it('should allow bulk deleting with delete permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemIds: JSON.stringify(['item-1', 'item-2']),
          category: 'TestCategory',
        });

        const result = await bulkDeleteItems(formData);

        expect(result.success).toBe(true);
      });

      it('should deny bulk deleting without delete permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemIds: JSON.stringify(['item-1', 'item-2']),
          category: 'TestCategory',
        });

        const result = await bulkDeleteItems(formData);

        expect(result.success).toBe(false);
      });
    });

    describe('reorderItems - Shared Access', () => {
      it('should allow reordering items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          activeItemId: 'item-1',
          overItemId: 'item-3',
          category: 'TestCategory',
        });

        const result = await reorderItems(formData);

        expect(result.success).toBe(true);
      });

      it('should deny reordering items with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          activeItemId: 'item-1',
          overItemId: 'item-3',
          category: 'TestCategory',
        });

        const result = await reorderItems(formData);

        expect(result.success).toBe(false);
      });
    });

    describe('createSubItem - Shared Access', () => {
      it('should allow creating sub-items with edit permission', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          parentId: 'item-1',
          text: 'New sub-item',
          category: 'TestCategory',
        });

        const result = await createSubItem(formData);

        expect(result.success).toBe(true);
      });

      it('should deny creating sub-items with read-only permission', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          parentId: 'item-1',
          text: 'New sub-item',
          category: 'TestCategory',
        });

        const result = await createSubItem(formData);

        expect(result.success).toBe(false);
      });
    });

    describe('Edge Cases - Shared Access', () => {
      it('should handle permission check for nested items', async () => {
        mockCanReach.mockResolvedValue(true);
        const checklistWithNested = {
          ...sharedChecklist,
          items: [
            {
              id: 'parent',
              text: 'Parent',
              completed: false,
              order: 0,
              children: [
                {
                  id: 'child',
                  text: 'Child',
                  completed: false,
                  order: 0,
                  children: [
                    { id: 'grandchild', text: 'Grandchild', completed: false, order: 0 },
                  ],
                },
              ],
            },
          ],
        };

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'grandchild',
          completed: 'true',
          category: 'TestCategory',
        });

        const result = await updateItem(checklistWithNested, formData, 'shared-user');

        expect(result.success).toBe(true);
      });

      it('should verify permission is checked before any item modification', async () => {
        mockCanReach.mockResolvedValue(false);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          completed: 'true',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(false);
        expect(mockCanReach).toHaveBeenCalled();
        expect(mockServerWriteFile).not.toHaveBeenCalled();
      });

      it('should handle concurrent item updates with shared access', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData1 = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          completed: 'true',
          category: 'TestCategory',
        });

        const formData2 = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-2',
          completed: 'true',
          category: 'TestCategory',
        });

        const [result1, result2] = await Promise.all([
          updateItem(sharedChecklist, formData1, 'shared-user'),
          updateItem(sharedChecklist, formData2, 'shared-user'),
        ]);

        expect(result1.success).toBe(true);
        expect(result2.success).toBe(true);
      });

      it('should maintain item ownership metadata when shared user edits', async () => {
        mockCanReach.mockResolvedValue(true);

        const formData = createFormData({
          uuid: 'test-uuid-123',
          itemId: 'item-1',
          text: 'Updated by shared user',
          completed: 'false',
          category: 'TestCategory',
        });

        const result = await updateItem(sharedChecklist, formData, 'shared-user');

        expect(result.success).toBe(true);
        expect(result.data?.owner).toBe('owner-user');
      });
    });
  });
  describe("concurrent writes on one checklist", () => {
    let disk: typeof mockChecklist;

    const shoppingList = () => ({
      ...structuredClone(mockChecklist),
      items: [
        { id: "item-1", text: "First item", completed: false, order: 0 },
        { id: "item-2", text: "Second item", completed: true, order: 1 },
        { id: "item-3", text: "Third item", completed: false, order: 2 },
      ],
    });

    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

    beforeEach(() => {
      disk = shoppingList();
      mockGetListById.mockImplementation(async () => {
        const snapshot = structuredClone(disk);
        await settle();
        return snapshot;
      });
      mockListToMarkdown.mockImplementation((list: typeof mockChecklist) =>
        JSON.stringify(list),
      );
      mockServerWriteFile.mockImplementation(
        async (_path: string, content: string) => {
          await settle();
          disk = JSON.parse(content);
        },
      );
    });

    it("should keep both ticks when two toggles land at once", async () => {
      const [first, second] = await Promise.all([
        updateItem(shoppingList(), createFormData({ itemId: "item-1", completed: "true" })),
        updateItem(shoppingList(), createFormData({ itemId: "item-3", completed: "true" })),
      ]);

      expect(first.success && second.success).toBe(true);
      expect(disk.items.find((item) => item.id === "item-1")?.completed).toBe(true);
      expect(disk.items.find((item) => item.id === "item-3")?.completed).toBe(true);
    });

    it("should keep both items when two adds land at once", async () => {
      await Promise.all([
        createItem(shoppingList(), createFormData({ text: "Milk" })),
        createItem(shoppingList(), createFormData({ text: "Eggs" })),
      ]);

      const texts = disk.items.map((item) => item.text);
      expect(texts).toEqual(expect.arrayContaining(["Milk", "Eggs"]));
      expect(disk.items).toHaveLength(5);
    });
  });

  describe("canonical persistence", () => {
    const forgedList = {
      ...mockChecklist,
      title: "Hijacked Title",
      owner: "attacker",
      category: "AttackerCategory",
      id: "attacker-file",
      tags: ["injected"],
      statuses: [{ id: "pwned", label: "Pwned", color: "red", order: 0 }],
      items: [
        { id: "item-1", text: "Replaced text", completed: false, order: 0 },
      ],
    };

    beforeEach(() => {
      mockGetListById.mockResolvedValue(structuredClone(mockChecklist));
    });

    it("should keep stored fields when updateItem gets a doctored checklist", async () => {
      const formData = createFormData({
        itemId: "item-1",
        completed: "true",
      });

      const result = await updateItem(forgedList as any, formData);

      expect(result.success).toBe(true);

      const persisted = mockListToMarkdown.mock.calls.at(-1)?.[0];
      expect(persisted.title).toBe("Test List");
      expect(persisted.owner).toBe("testuser");
      expect(persisted.category).toBe("TestCategory");
      expect(persisted.id).toBe("test-list");
      expect(persisted.items).toHaveLength(3);
      expect(persisted.items[0].text).toBe("First item");
      expect(persisted.items[0].completed).toBe(true);
    });

    it("should keep stored fields when createItem gets a doctored checklist", async () => {
      const formData = createFormData({ text: "Fresh item" });

      const result = await createItem(forgedList as any, formData);

      expect(result.success).toBe(true);

      const persisted = mockListToMarkdown.mock.calls.at(-1)?.[0];
      expect(persisted.title).toBe("Test List");
      expect(persisted.owner).toBe("testuser");
      expect(persisted.category).toBe("TestCategory");
      expect(persisted.items).toHaveLength(4);
      expect(persisted.items[0].text).toBe("Fresh item");
      expect(persisted.items[1].text).toBe("First item");
    });

    it("should look the checklist up by uuid for the acting user", async () => {
      const formData = createFormData({ itemId: "item-1", text: "Renamed" });

      await updateItem(forgedList as any, formData);

      expect(mockGetListById).toHaveBeenCalledWith("test-uuid-123", "testuser");
    });

    it("should refuse when there is no session, whatever name is passed", async () => {
      mockGetUsername.mockResolvedValue("");
      mockGetCurrentUser.mockResolvedValue(null);

      const formData = createFormData({ itemId: "item-1", completed: "true" });

      const result = await updateItem(
        mockChecklist as any,
        formData,
        "apiuser",
      );

      expect(result.success).toBe(false);
      expect(mockServerWriteFile).not.toHaveBeenCalled();
    });

    it("should let an api principal act through the server-only editor", async () => {
      mockGetUsername.mockResolvedValue("");
      mockGetCurrentUser.mockResolvedValue(null);

      const formData = createFormData({ itemId: "item-1", completed: "true" });

      const result = await editItem(
        { username: "apiuser" } as any,
        mockChecklist as any,
        formData,
      );

      expect(result.success).toBe(true);
      expect(mockGetListById).toHaveBeenCalledWith("test-uuid-123", "apiuser");
    });
  });
});
