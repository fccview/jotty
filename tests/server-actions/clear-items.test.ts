import { describe, it, expect, beforeEach, vi } from "vitest";
import { createFormData } from "../setup";
import { Checklist, Item } from "@/app/_types";

const mockGetListById = vi.fn();
const mockWrite = vi.fn();
const mockToMarkdown = vi.fn();

vi.mock("@/app/_server/actions/users", () => ({
  getCurrentUser: vi.fn().mockResolvedValue({ username: "owner" }),
}));

vi.mock("@/app/_server/actions/share/queries", () => ({
  reachableFile: vi.fn().mockResolvedValue("data/checklists/owner/list.md"),
}));

vi.mock("@/app/_server/actions/checklist/queries", () => ({
  getListById: (...args: unknown[]) => mockGetListById(...args),
}));

vi.mock("@/app/_server/actions/file", () => ({
  serverWriteFile: (...args: unknown[]) => mockWrite(...args),
}));

vi.mock("@/app/_utils/checklist-utils", () => ({
  listToMarkdown: (list: Checklist) => mockToMarkdown(list),
}));

vi.mock("@/app/_server/actions/ws/broadcast", () => ({
  broadcast: vi.fn().mockResolvedValue(undefined),
}));

import { clearAllChecklistItems } from "@/app/_server/actions/checklist/converters";

const item = (id: string, completed: boolean, children?: Item[]): Item =>
  ({ id, text: id, completed, order: 0, children }) as Item;

const list = (items: Item[]) =>
  ({ id: "list", uuid: "list-uuid", title: "List", items, category: "" }) as unknown as Checklist;

const clear = (type: "completed" | "incomplete") =>
  clearAllChecklistItems(createFormData({ uuid: "list-uuid", type }));

const keptIds = () => (mockToMarkdown.mock.calls.at(-1)![0] as Checklist).items.map((i) => i.id);

describe("clearing a section of a checklist", () => {
  beforeEach(() => {
    mockWrite.mockReset().mockResolvedValue(undefined);
    mockToMarkdown.mockReset().mockReturnValue("");
    mockGetListById
      .mockReset()
      .mockResolvedValue(list([item("parent", true, [item("child", false)]), item("done", true)]));
  });

  it("keeps a ticked parent whose child was reopened, like the completed section shows", async () => {
    const result = await clear("completed");

    expect(result.success).toBe(true);
    expect(keptIds()).toEqual(["parent"]);
  });

  it("clears that same parent from the incomplete section", async () => {
    const result = await clear("incomplete");

    expect(result.success).toBe(true);
    expect(keptIds()).toEqual(["done"]);
  });
});
