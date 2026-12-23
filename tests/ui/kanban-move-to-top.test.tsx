// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import type { Checklist, Item } from "@/app/_types";

const mockDrop = vi.fn();
const mockStatusUpdate = vi.fn();
const mockToast = vi.fn();
let mockCanEdit = true;

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/app/_providers/AppModeProvider", () => ({
  useAppMode: () => ({ user: { username: "alice" }, usersPublicData: [], allSharedItems: null, tagsEnabled: false }),
}));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: mockToast }) }));
vi.mock("@/app/_providers/PermissionsProvider", () => ({
  usePermissions: () => ({ permissions: { canEdit: mockCanEdit, canDelete: mockCanEdit } }),
}));
vi.mock("@/app/_server/actions/checklist-item", () => ({
  dropItem: (formData: FormData) => mockDrop(formData),
  updateItemStatus: (formData: FormData) => mockStatusUpdate(formData),
  createItem: vi.fn(),
  createBulkItems: vi.fn(),
  updateItem: vi.fn(),
  deleteItem: vi.fn(),
  archiveItem: vi.fn(),
  unarchiveItem: vi.fn(),
}));
vi.mock("@/app/_server/actions/checklist", () => ({
  getListById: vi.fn(),
  updateChecklistStatuses: vi.fn(),
}));
vi.mock("@/app/_hooks/settings/useQuickSetting", () => ({ useQuickValue: () => null }));
vi.mock("@/app/_hooks/usePreferredDateTime", () => ({
  usePreferredDateTime: () => ({
    formatDateString: (value: string) => value,
    formatDateTimeString: (value: string) => value,
    formatTimeString: (value: string) => value,
  }),
}));
vi.mock("@/app/_hooks/useItemLinkSuggestions", () => ({ useItemLinkSuggestions: () => ({ handleKeyDown: () => false }) }));
vi.mock("@/app/_components/FeatureComponents/Checklists/Parts/Common/ItemLinkPopup", () => ({ ItemLinkPopup: () => null }));
vi.mock("@/app/_components/FeatureComponents/Checklists/Parts/Common/ChecklistHeading", () => ({ ChecklistHeading: () => null }));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/ReferencedBySection", () => ({ ReferencedBySection: () => null }));
vi.mock("@/app/_components/FeatureComponents/Kanban/CalendarView", () => ({ CalendarView: () => null }));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanCardDetail", () => ({ KanbanCardDetail: () => null }));
vi.mock("@/app/_components/FeatureComponents/Kanban/StatusManager", () => ({ StatusManager: () => null }));
vi.mock("@/app/_components/FeatureComponents/Kanban/ArchivedItems", () => ({ ArchivedItems: () => null }));
vi.mock("@/app/_components/GlobalComponents/Modals/BulkPasteModal/BulkPasteModal", () => ({ BulkPasteModal: () => null }));

import { Kanban } from "@/app/_components/FeatureComponents/Kanban/Kanban";
import { applyDrop } from "@/app/_utils/kanban/board-utils";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const card = (id: string, text: string, status: string, order: number): Item =>
  ({ id, text, status, order, completed: false }) as Item;

const board = {
  uuid: "board-1",
  id: "board",
  title: "Board",
  type: "kanban",
  statuses: [
    { id: "todo", label: "To Do", order: 0 },
    { id: "doing", label: "Doing", order: 1 },
  ],
  items: [
    card("a", "apple", "todo", 0),
    card("b", "banana", "todo", 1),
    card("c", "cherry", "todo", 2),
    card("d", "damson", "doing", 3),
    card("e", "elderberry", "doing", 4),
    card("o", "orphan", "gone", 5),
  ],
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
} as unknown as Checklist;

let host: HTMLElement;
let root: Root;

const flush = async () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const mount = async () => {
  await act(async () => root.render(createElement(Kanban, { checklist: structuredClone(board), onUpdate: vi.fn() })));
  await flush();
};

const cardEl = (text: string) => host.querySelector(`[aria-label="${text}"]`) as HTMLElement;

const shown = () =>
  Array.from(host.querySelectorAll('[aria-label]'))
    .map((el) => el.getAttribute("aria-label") as string)
    .filter((label) => board.items.some((item) => item.text === label));

const openMenu = async (text: string) =>
  act(async () => (cardEl(text).querySelector('[aria-label="common.moreOptions"]') as HTMLElement).click());

const entry = (text: string) =>
  Array.from(cardEl(text).querySelectorAll("button")).find((button) => button.textContent === "kanban.moveToTop");

const press = async (text: string) => {
  await openMenu(text);
  await act(async () => entry(text)!.click());
  await flush();
};

const search = async (value: string) => {
  const input = host.querySelector('input[placeholder="kanban.searchPlaceholder"]') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const sent = () => Object.fromEntries((mockDrop.mock.calls[0][0] as FormData).entries());

describe("kanban move to top", () => {
  beforeEach(() => {
    mockCanEdit = true;
    mockDrop.mockReset();
    mockStatusUpdate.mockReset();
    mockToast.mockReset();
    localStorage.clear();
    mockDrop.mockImplementation(async (formData: FormData) => ({
      success: true,
      data: applyDrop(
        structuredClone(board),
        formData.get("itemId") as string,
        formData.get("targetStatus") as string,
        Number(formData.get("targetIndex")),
        "alice",
        "2024-02-01T00:00:00.000Z",
      ),
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("puts the card first in its own column", async () => {
    await mount();
    await press("cherry");

    expect(sent()).toEqual({ uuid: "board-1", itemId: "c", targetStatus: "todo", targetIndex: "0" });
    expect(shown().slice(0, 4)).toEqual(["cherry", "apple", "banana", "orphan"]);
  });

  it("goes to the real top while a search hides the cards above", async () => {
    await mount();
    await search("rr");
    expect(shown()).toEqual(["cherry", "elderberry"]);

    await press("cherry");
    expect(sent().targetIndex).toBe("0");

    await search("");
    expect(shown().slice(0, 3)).toEqual(["cherry", "apple", "banana"]);
  });

  it("leaves a running timer running", async () => {
    const key = "jotty-timer-board-1-c";
    const timer = JSON.stringify({ startTime: new Date(Date.now() - 60000).toISOString(), isRunning: true });
    localStorage.setItem(key, timer);
    await mount();
    await press("cherry");

    expect(mockDrop).toHaveBeenCalledTimes(1);
    expect(mockStatusUpdate).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(timer);
  });

  it("is not offered on the card that is already first", async () => {
    await mount();
    await openMenu("apple");
    expect(entry("apple")).toBeUndefined();
    await openMenu("damson");
    expect(entry("damson")).toBeUndefined();
  });

  it("is offered on a card that only looks first because of a search", async () => {
    await mount();
    await search("banana");
    await openMenu("banana");
    expect(entry("banana")).toBeDefined();
  });

  it("is not offered without edit permission", async () => {
    mockCanEdit = false;
    await mount();
    await openMenu("cherry");
    expect(cardEl("cherry").textContent).toContain("tasks.viewTask");
    expect(entry("cherry")).toBeUndefined();
  });

  it("sends the column id for a card whose status is gone", async () => {
    await mount();
    await press("orphan");

    expect(sent()).toMatchObject({ itemId: "o", targetStatus: "todo", targetIndex: "0" });
  });

  it("puts the card back and says so when the move fails", async () => {
    mockDrop.mockResolvedValue({ success: false, error: "Permission denied" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mount();
    await press("cherry");

    expect(shown().slice(0, 4)).toEqual(["apple", "banana", "cherry", "orphan"]);
    expect(mockToast).toHaveBeenCalledWith({ type: "error", title: "common.error", message: "kanban.moveFailed" });
  });

  const queue = () => {
    const settle: ((response: unknown) => void)[] = [];
    mockDrop.mockImplementation(() => new Promise((resolve) => settle.push(resolve)));
    return async (move: number, response: unknown) => {
      await act(async () => settle[move](response));
      await flush();
    };
  };

  const failed = { success: false, error: "offline" };

  it("goes back to the saved order when two moves in a row both fail", async () => {
    const answer = queue();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mount();
    await press("cherry");
    await press("banana");
    await answer(0, failed);
    await answer(1, failed);

    expect(shown().slice(0, 4)).toEqual(["apple", "banana", "cherry", "orphan"]);
  });

  it("keeps the first move when only the second one fails", async () => {
    const answer = queue();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mount();
    await press("cherry");
    await press("banana");
    await answer(0, { success: true, data: applyDrop(structuredClone(board), "c", "todo", 0, "alice", "2024-02-01T00:00:00.000Z") });
    await answer(1, failed);

    expect(shown().slice(0, 4)).toEqual(["cherry", "apple", "banana", "orphan"]);
  });
});
