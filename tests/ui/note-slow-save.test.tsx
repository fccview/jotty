// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, createElement, useEffect, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type { Note } from "@/app/_types";

const { updateNote, push, markSaved, showToast, settings, editorUrl } = vi.hoisted(() => ({
  updateNote: vi.fn(),
  push: vi.fn(),
  markSaved: vi.fn(),
  showToast: vi.fn(),
  settings: { autosave: false, mode: "view" },
  editorUrl: { get: () => null },
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => editorUrl,
}));
vi.mock("@/app/_hooks/settings/useQuickSetting", () => ({ useQuickValue: () => settings.autosave }));
vi.mock("@/app/_utils/editor-activity-store", () => ({
  useEditorActivityStore: () => ({ register: vi.fn(), unregister: vi.fn() }),
}));
vi.mock("@/app/_providers/NavigationGuardProvider", () => ({
  useNavigationGuard: () => ({
    registerNavigationGuard: vi.fn(),
    unregisterNavigationGuard: vi.fn(),
    executePendingNavigation: vi.fn(),
    clearPendingNavigation: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  }),
}));
vi.mock("@/app/_providers/AppModeProvider", () => ({
  useAppMode: () => ({ user: { username: "alice", notesDefaultMode: settings.mode } }),
}));
vi.mock("@/app/_providers/PermissionsProvider", () => ({
  usePermissions: () => ({ permissions: { canEdit: true } }),
}));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast }) }));
vi.mock("@/app/_hooks/useMinimalMode", () => ({ useMinimalMode: () => false }));
vi.mock("@/app/_server/actions/note", () => ({ updateNote, deleteNote: vi.fn() }));
vi.mock("@/app/_server/actions/pgp", () => ({ encryptNoteContent: vi.fn() }));
vi.mock("@/app/_server/actions/xchacha", () => ({ encryptXChaCha: vi.fn() }));
vi.mock("@/app/_server/actions/log/client", () => ({ logClientAudit: vi.fn() }));
vi.mock("@/app/_hooks/useLiveSession", () => ({ markSaved, discardDraft: vi.fn(), hasDraft: vi.fn(), onRejoin: vi.fn() }));
vi.mock("@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal", () => ({
  ConfirmModal: () => null,
}));

import { useNoteEditor } from "@/app/_hooks/useNoteEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOTE = { uuid: "u1", id: "plan", title: "Plan", category: "Home", content: "first", owner: "alice" } as Note;

type Api = ReturnType<typeof useNoteEditor>;
const probe: { api: Api | null; show: (note: Note) => void } = { api: null, show: () => {} };
let root: Root;
let answer: (saved: Partial<Note>) => Promise<boolean | undefined>;
let saving: Promise<boolean>;

const Probe = () => {
  const [note, setNote] = useState(NOTE);
  const api = useNoteEditor({ note, onUpdate: setNote, onDelete: vi.fn() });
  useEffect(() => {
    probe.api = api;
    probe.show = setNote;
  });
  return null;
};

const api = () => probe.api as Api;
const type = (content: string) => act(async () => api().handleEditorContentChange(content, true, true));

const startSaving = async () => {
  let resolve: (value: object) => void = () => {};
  updateNote.mockReturnValue(new Promise((done) => (resolve = done)));
  await act(async () => api().handleEdit());
  await type("first, then this");
  await act(async () => {
    saving = api().handleSave();
  });
  answer = async (saved) => {
    await act(async () => resolve({ success: true, data: { ...NOTE, ...saved } }));
    return saving;
  };
};

describe("typing while a note is still saving", () => {
  beforeEach(async () => {
    updateNote.mockReset();
    push.mockReset();
    markSaved.mockReset();
    showToast.mockReset();
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    await startSaving();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  it("keeps the words, unsaved, with the editor open", async () => {
    await type("first, then this, and more");
    const done = await answer({ content: "first, then this" });

    expect(api().editorContent).toBe("first, then this, and more");
    expect(api().isEditing).toBe(true);
    expect(api().hasUnsavedChanges).toBe(true);
    expect(markSaved).toHaveBeenLastCalledWith("u1", "first, then this", "first, then this");
    expect(push).not.toHaveBeenCalled();
    expect(done).toBe(false);
  });

  it("keeps them when the saved note arrives before the answer", async () => {
    await type("first, then this, and more");
    await act(async () => probe.show({ ...NOTE, content: "first, then this" }));

    expect(api().editorContent).toBe("first, then this, and more");
    expect(api().isEditing).toBe(true);
  });

  it("keeps a title typed meanwhile", async () => {
    await act(async () => api().setTitle("Plan B"));
    await answer({ content: "first, then this" });

    expect(api().title).toBe("Plan B");
    expect(api().isEditing).toBe(true);
    expect(api().hasUnsavedChanges).toBe(true);
  });

  it("closes the editor as before when nothing else was typed", async () => {
    const done = await answer({ content: "first, then this" });

    expect(api().editorContent).toBe("first, then this");
    expect(api().isEditing).toBe(false);
    expect(api().hasUnsavedChanges).toBe(false);
    expect(push).toHaveBeenCalled();
    expect(done).toBe(true);
  });

  it("takes later changes again once a save has caught up", async () => {
    await type("first, then this, and more");
    await answer({ content: "first, then this" });
    updateNote.mockResolvedValue({ success: true, data: { ...NOTE, content: "first, then this, and more" } });
    await act(async () => api().handleSave());
    await act(async () => probe.show({ ...NOTE, content: "from the other device" }));

    expect(api().editorContent).toBe("from the other device");
  });
});

const holdSaves = () => {
  const writes: string[] = [];
  const waiting: (() => void)[] = [];
  let lane = Promise.resolve();
  updateNote.mockReset().mockImplementation((form: FormData) => {
    const content = String(form.get("content"));
    const title = String(form.get("title"));
    const turn = lane.then(
      () =>
        new Promise<object>((done) =>
          waiting.push(() => {
            writes.push(content);
            done({ success: true, data: { ...NOTE, title, content, updatedAt: String(writes.length) } });
          }),
        ),
    );
    lane = turn.then(() => undefined);
    return turn;
  });
  const answerNext = () => act(async () => waiting.shift()!());
  return { writes, answerNext };
};

describe("the file and the screen agree", () => {
  beforeEach(async () => {
    push.mockReset();
    showToast.mockReset();
    root = createRoot(document.createElement("div"));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    settings.autosave = false;
    settings.mode = "view";
  });

  const open = async () => {
    await act(async () => root.render(createElement(Probe)));
    await act(async () => api().handleEdit());
  };

  const save = () =>
    act(async () => {
      void api().handleSave();
    });

  it("sends the newest text when Save waits for an autosave", async () => {
    settings.autosave = true;
    const { writes, answerNext } = holdSaves();
    await open();
    await type("one");
    await save();
    await type("one two");
    await answerNext();
    await answerNext();
    await answerNext();

    expect(writes.at(-1)).toBe("one two");
    expect(api().editorContent).toBe("one two");
  });

  it("stays unsaved when an older answer comes after a newer word", async () => {
    settings.mode = "edit";
    const { writes, answerNext } = holdSaves();
    await open();
    await type("one");
    await save();
    await save();
    await answerNext();
    await type("one two");
    await answerNext();

    expect(writes.at(-1)).toBe("one");
    expect(api().editorContent).toBe("one two");
    expect(api().hasUnsavedChanges).toBe(true);
  });

  const saveTwiceThenPage = async () => {
    settings.mode = "edit";
    const held = holdSaves();
    await open();
    await type("one");
    await save();
    await type("one two");
    await save();
    return held;
  };
  const pageWithFirst = () => act(async () => probe.show({ ...NOTE, content: "one", updatedAt: "page" }));

  it("keeps the newer words when the page of an earlier save arrives first", async () => {
    const { writes, answerNext } = await saveTwiceThenPage();
    await pageWithFirst();
    expect(api().editorContent).toBe("one two");

    await save();
    await answerNext();
    await answerNext();
    await answerNext();

    expect(writes.at(-1)).toBe("one two");
    expect(api().editorContent).toBe("one two");
    expect(showToast).not.toHaveBeenCalled();
  });

  it.each(["before", "after"])("does not blame somebody else for your own page, %s its answer", async (when) => {
    const { answerNext } = await saveTwiceThenPage();
    await type("one two three");
    if (when === "before") await pageWithFirst();
    await answerNext();
    if (when === "after") await pageWithFirst();
    await answerNext();

    expect(api().editorContent).toBe("one two three");
    expect(showToast).not.toHaveBeenCalled();
  });

  it("keeps a title that was changed back while saving", async () => {
    const { answerNext } = holdSaves();
    await open();
    await act(async () => api().setTitle("Plan B"));
    await save();
    await act(async () => api().setTitle("Plan"));
    await answerNext();

    expect(api().title).toBe("Plan");
    expect(api().hasUnsavedChanges).toBe(true);
  });

  it("says so when somebody else's save lands while there is typing to keep", async () => {
    const { answerNext } = holdSaves();
    await open();
    await type("mine");
    await save();
    await type("mine, more");
    await act(async () => probe.show({ ...NOTE, content: "theirs" }));
    await answerNext();

    expect(api().editorContent).toBe("mine, more");
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: "notes.changedElsewhere" }));
  });
});
