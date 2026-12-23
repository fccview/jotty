// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type { Checklist } from "@/app/_types";

const { updateItem, updateItemStatus, showToast, pickLink } = vi.hoisted(() => ({
  updateItem: vi.fn(),
  updateItemStatus: vi.fn(),
  showToast: vi.fn(),
  pickLink: vi.fn(),
}));

const NOTHING = vi.hoisted(() => () => null);

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key} ${Object.values(values).join(" ")}` : key,
}));
vi.mock("@/app/_server/actions/checklist-item", () => ({
  updateItem,
  updateItemStatus,
  createSubItem: vi.fn(),
  deleteItem: vi.fn(),
  bulkToggleItems: vi.fn(),
}));
vi.mock("@/app/_providers/PermissionsProvider", () => ({
  usePermissions: () => ({ permissions: { canEdit: true } }),
}));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast }) }));
vi.mock("@/app/_providers/AppModeProvider", () => ({
  useAppMode: () => ({ user: { username: "alice" }, usersPublicData: [] }),
}));
vi.mock("@/app/_hooks/usePreferredDateTime", () => ({
  usePreferredDateTime: () => ({
    formatDateTimeString: String,
    formatDateString: String,
    formatTimeString: String,
  }),
}));
vi.mock("@/app/_hooks/kanban/useKanbanItem", () => ({
  useKanbanItem: () => ({ totalTime: 0, currentTime: 0, isRunning: false }),
}));
vi.mock("@/app/_hooks/kanban/useBoardPeople", () => ({
  useBoardPeople: () => ({ people: [], mentionable: [], reload: vi.fn() }),
}));
vi.mock("@/app/_hooks/kanban/useAssignee", () => ({
  useAssignee: () => ({ pendingShare: null, isSaving: false }),
}));
vi.mock("@/app/_hooks/useItemLinkSuggestions", () => ({
  useItemLinkSuggestions: () => ({ handleKeyDown: pickLink }),
}));
vi.mock("@/app/_components/FeatureComponents/Checklists/Parts/Common/ItemLinkPopup", () => ({
  ItemLinkPopup: NOTHING,
}));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/UnifiedMarkdownRenderer", () => ({
  UnifiedMarkdownRenderer: ({ content }: { content: string }) => <div>{content}</div>,
}));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanCardDetailSubtasks", () => ({ KanbanCardDetailSubtasks: NOTHING }));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanCardDetailComments", () => ({ KanbanCardDetailComments: NOTHING }));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanCardHistory", () => ({ KanbanCardHistory: NOTHING }));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanAssigneePicker", () => ({ KanbanAssigneePicker: NOTHING }));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanItemTimer", () => ({ KanbanItemTimer: NOTHING }));
vi.mock("@/app/_components/FeatureComponents/Kanban/KanbanCardDetailProperties", () => ({
  KanbanCardDetailProperties: ({ onStatusChange }: { onStatusChange: (status: string) => void }) => (
    <button data-testid="to-progress" onClick={() => onStatusChange("in_progress")} />
  ),
}));
vi.mock("@/app/_components/FeatureComponents/Kanban/TaskDescriptionEditor", () => ({
  TaskDescriptionEditor: ({
    content,
    onContentChange,
  }: {
    content: string;
    onContentChange: (value: string) => void;
  }) => <textarea value={content} onChange={(e) => onContentChange(e.target.value)} />,
}));

import { KanbanCardDetail } from "@/app/_components/FeatureComponents/Kanban/KanbanCardDetail";
import { UnsavedChangesModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/UnsavedChangesModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TYPED = "typed before the status change";
const SAVE_AND_LEAVE = "common.saveAndLeave";
const DISCARD = "common.discard";
const KEEP_EDITING = "common.cancel";
const QUESTION = "common.whatToDoWithUnsavedChanges";
const SLIDE_MS = 320;

const board = (fields: Record<string, string> = {}): Checklist =>
  ({
    id: "board",
    uuid: "88888888-8888-4888-8888-888888888888",
    title: "Board",
    type: "kanban",
    items: [{ id: "card-1", text: "Card", completed: false, order: 0, status: "todo", ...fields }],
  }) as unknown as Checklist;

const onClosed = vi.fn();
let host: HTMLElement;
let root: Root;

const Board = ({ start }: { start: Checklist }) => {
  const [checklist, setChecklist] = useState(start);
  const [isOpen, setIsOpen] = useState(true);
  if (!isOpen) return null;
  return (
    <KanbanCardDetail
      checklist={checklist}
      item={checklist.items[0]}
      isOpen
      onClose={() => {
        onClosed();
        setIsOpen(false);
      }}
      onUpdate={setChecklist}
    />
  );
};

const settle = (ms = 50) => act(async () => void vi.advanceTimersByTime(ms));

const open = async (start = board()) => {
  await act(async () => root.render(<Board start={start} />));
  await settle();
};

const live = <T extends HTMLElement>(selector: string) =>
  Array.from(document.querySelectorAll<T>(selector)).filter((node) => !node.closest("[inert]"));

const press = (node: HTMLElement) => act(async () => node.click());

const pressButton = async (label: string) => {
  const button = live<HTMLButtonElement>("button").filter((node) => node.textContent === label).at(-1);
  await press(button!);
};

const setValue = (node: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });

const editor = () => live<HTMLTextAreaElement>("textarea")[0];
const titleField = () => live<HTMLInputElement>('input[type="text"]')[0];
const startEditing = () => press(live(".cursor-pointer")[0]);
const isAsking = () => live("p").some((node) => node.textContent === QUESTION);

const type = async (text = TYPED) => {
  await startEditing();
  await setValue(editor(), text);
};

const pressEscape = () =>
  act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });

const escapeTitle = (init: KeyboardEventInit = {}) =>
  act(async () => {
    titleField().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }),
    );
  });

const typeBoth = async () => {
  await type();
  await setValue(titleField(), "Another title");
};

const waysOut = [
  { way: "the close button", leave: () => press(live('[aria-label="common.close"]')[0]) },
  { way: "Escape", leave: pressEscape },
  {
    way: "a click outside",
    leave: () =>
      act(async () => {
        live(".jotty-modal-backdrop").at(-1)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      }),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  pickLink.mockReturnValue(false);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  updateItemStatus.mockImplementation(async (form: FormData) => ({
    success: true,
    data: board({ status: String(form.get("status")) }),
  }));
  updateItem.mockImplementation(async (list: Checklist, form: FormData) => ({
    success: true,
    data: board({
      status: list.items[0].status || "",
      text: String(form.get("text") ?? list.items[0].text),
      description: String(form.get("description") ?? ""),
    }),
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.getElementById("modal-portal-root")?.replaceChildren();
  vi.useRealTimers();
});

describe("Card with unsaved text (#686)", () => {
  it("keeps the typed description when the status changes", async () => {
    await open();
    await type();
    await press(live('[data-testid="to-progress"]')[0]);

    expect(updateItemStatus).toHaveBeenCalledTimes(1);
    expect(editor().value).toBe(TYPED);
  });

  it.each(waysOut)("asks before $way drops it", async ({ leave }) => {
    await open();
    await type();
    await press(live('[data-testid="to-progress"]')[0]);
    await leave();
    await settle();

    expect(onClosed).not.toHaveBeenCalled();
    expect(isAsking()).toBe(true);
    expect(editor().value).toBe(TYPED);
  });

  it("asks for an unsaved title too", async () => {
    await open();
    await startEditing();
    await setValue(titleField(), "Another title");
    await pressEscape();
    await settle();

    expect(onClosed).not.toHaveBeenCalled();
    expect(isAsking()).toBe(true);
  });

  it.each(waysOut)("closes at once with $way when nothing was edited", async ({ leave }) => {
    await open();
    await leave();

    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(isAsking()).toBe(false);
  });

  it("closes at once when the editor is open but nothing changed", async () => {
    await open(board({ description: "already here\\n" }));
    await startEditing();
    await pressEscape();

    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("goes back to the card on keep editing", async () => {
    await open();
    await type();
    await pressEscape();
    await settle();
    await pressButton(KEEP_EDITING);
    await settle(SLIDE_MS * 2);

    expect(onClosed).not.toHaveBeenCalled();
    expect(isAsking()).toBe(false);
    expect(editor().value).toBe(TYPED);
  });

  it("goes back to the card when Escape answers the question", async () => {
    await open();
    await type();
    await pressEscape();
    await settle();
    await pressEscape();
    await settle(SLIDE_MS * 2);

    expect(onClosed).not.toHaveBeenCalled();
    expect(isAsking()).toBe(false);
    expect(editor().value).toBe(TYPED);
  });

  it("leaves without saving on discard", async () => {
    await open();
    await type();
    await pressEscape();
    await settle();
    await pressButton(DISCARD);

    expect(updateItem).not.toHaveBeenCalled();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("saves the text, then leaves", async () => {
    await open();
    await type();
    await pressEscape();
    await settle();
    await pressButton(SAVE_AND_LEAVE);

    expect(updateItem).toHaveBeenCalledTimes(1);
    expect(updateItem.mock.calls[0][1].get("description")).toBe(TYPED);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it.each([
    { how: "is refused", fail: () => updateItem.mockResolvedValue({ success: false, error: "no" }) },
    { how: "throws", fail: () => updateItem.mockRejectedValue(new Error("offline")) },
  ])("stays open with the text when the save $how", async ({ fail }) => {
    fail();
    await open();
    await type();
    await pressEscape();
    await settle();
    await pressButton(SAVE_AND_LEAVE);
    await settle(SLIDE_MS * 2);

    expect(onClosed).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    expect(isAsking()).toBe(false);
    expect(editor().value).toBe(TYPED);
  });

  describe("the question as notes use it", () => {
    const onKeep = vi.fn();
    const onSave = vi.fn();
    const onDiscard = vi.fn();

    beforeEach(async () => {
      await act(async () =>
        root.render(<UnsavedChangesModal isOpen onClose={onKeep} onSave={onSave} onDiscard={onDiscard} />),
      );
      await settle();
    });

    it("has all its buttons enabled", async () => {
      expect(live<HTMLButtonElement>("button").some((node) => node.disabled)).toBe(false);
      await pressButton(SAVE_AND_LEAVE);
      await pressButton(DISCARD);
      await pressButton(KEEP_EDITING);

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onDiscard).toHaveBeenCalledTimes(1);
      expect(onKeep).toHaveBeenCalledTimes(1);
    });

    it.each(waysOut)("closes with $way", async ({ leave }) => {
      await leave();

      expect(onKeep).toHaveBeenCalledTimes(1);
    });
  });

  describe("while the save is still running", () => {
    const SAVED = () => ({ success: true, data: board({ description: TYPED }) });

    const saveSlowly = async (show: () => Promise<void> = open) => {
      let resolveSave = (_: unknown) => {};
      updateItem.mockImplementation(() => new Promise((resolve) => (resolveSave = resolve)));
      await show();
      await settle();
      await type();
      await pressEscape();
      await settle();
      await pressButton(SAVE_AND_LEAVE);
      return (result: unknown) => act(async () => resolveSave(result));
    };

    const answers = [
      ...waysOut.map(({ way, leave }) => ({
        way,
        leave: way === "the close button" ? () => press(live('[aria-label="common.close"]').at(-1)!) : leave,
      })),
      { way: "Cancel", leave: () => pressButton(KEEP_EDITING) },
      { way: "Discard", leave: () => pressButton(DISCARD) },
    ];

    it.each(answers)("$way does nothing until it answers", async ({ leave }) => {
      const answer = await saveSlowly();
      await leave();
      await settle(SLIDE_MS * 2);

      expect(isAsking()).toBe(true);
      expect(onClosed).not.toHaveBeenCalled();

      await answer(SAVED());
      expect(onClosed).toHaveBeenCalledTimes(1);
    });

    it("saves once on two quick clicks", async () => {
      const answer = await saveSlowly();
      await pressButton(SAVE_AND_LEAVE);
      await answer(SAVED());

      expect(updateItem).toHaveBeenCalledTimes(1);
    });

    it("lifts the block and keeps the text when it fails", async () => {
      const answer = await saveSlowly();
      await answer({ success: false, error: "no" });
      await settle(SLIDE_MS * 2);

      expect(isAsking()).toBe(false);
      expect(editor().value).toBe(TYPED);

      await pressEscape();
      await settle();
      await pressButton(DISCARD);
      expect(onClosed).toHaveBeenCalledTimes(1);
    });

    it("doesn't close anything once the card is gone", async () => {
      const answer = await saveSlowly();
      await act(async () => root.render(null));
      await answer(SAVED());

      expect(onClosed).not.toHaveBeenCalled();
    });

    it("leaves the next card alone when the item changes underneath", async () => {
      const next = board({ id: "card-2", text: "Next card", description: "next text" });
      const show = (list: Checklist) =>
        act(async () =>
          root.render(
            <KanbanCardDetail checklist={list} item={list.items[0]} isOpen onClose={onClosed} onUpdate={vi.fn()} />,
          ),
        );
      const answer = await saveSlowly(() => show(board()));
      await show(next);
      await answer(SAVED());
      await settle(SLIDE_MS * 2);

      expect(onClosed).not.toHaveBeenCalled();
      await startEditing();
      expect(titleField().value).toBe("Next card");
      expect(editor().value).toBe("next text");
    });
  });

  describe("Escape in the title field", () => {
    it("asks before it drops the title and the description", async () => {
      await open();
      await typeBoth();
      await escapeTitle();
      await settle();

      expect(isAsking()).toBe(true);
      expect(titleField().value).toBe("Another title");
      expect(editor().value).toBe(TYPED);
    });

    it("goes back to the text when Escape answers the question", async () => {
      await open();
      await typeBoth();
      await escapeTitle();
      await settle();
      await pressEscape();
      await settle(SLIDE_MS * 2);

      expect(isAsking()).toBe(false);
      expect(onClosed).not.toHaveBeenCalled();
      expect(titleField().value).toBe("Another title");
      expect(editor().value).toBe(TYPED);
    });

    it("closes the card on discard, like every other way out", async () => {
      await open();
      await typeBoth();
      await escapeTitle();
      await settle();
      await pressButton(DISCARD);

      expect(updateItem).not.toHaveBeenCalled();
      expect(onClosed).toHaveBeenCalledTimes(1);
    });

    it("stops editing and stays on the card when nothing changed", async () => {
      await open();
      await startEditing();
      await escapeTitle();

      expect(isAsking()).toBe(false);
      expect(editor()).toBeUndefined();
      expect(onClosed).not.toHaveBeenCalled();
    });

    it("leaves the text alone while the link suggestions take the key", async () => {
      await open();
      await typeBoth();
      pickLink.mockImplementation((event: { preventDefault: () => void }) => {
        event.preventDefault();
        return true;
      });
      await escapeTitle();
      await settle();

      expect(isAsking()).toBe(false);
      expect(editor().value).toBe(TYPED);
    });

    it("does nothing while composing", async () => {
      await open();
      await typeBoth();
      await escapeTitle({ isComposing: true });
      await settle();

      expect(isAsking()).toBe(false);
      expect(titleField().value).toBe("Another title");
    });
  });

  it("still discards without asking on the cancel button", async () => {
    await open();
    await typeBoth();
    await pressButton(KEEP_EDITING);

    expect(isAsking()).toBe(false);
    expect(editor()).toBeUndefined();
    expect(updateItem).not.toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();
  });
});
