// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, createElement, useEffect, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type { Note } from "@/app/_types";

const { updateNote, push, saveDraft, editorUrl } = vi.hoisted(() => ({
  updateNote: vi.fn(),
  push: vi.fn(),
  saveDraft: vi.fn(),
  editorUrl: { get: () => null },
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => editorUrl,
}));
vi.mock("@/app/_hooks/settings/useQuickSetting", () => ({ useQuickValue: () => false }));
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
vi.mock("@/app/_providers/AppModeProvider", () => ({ useAppMode: () => ({ user: { username: "alice" } }) }));
vi.mock("@/app/_providers/PermissionsProvider", () => ({
  usePermissions: () => ({ permissions: { canEdit: true } }),
}));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/app/_hooks/useMinimalMode", () => ({ useMinimalMode: () => false }));
vi.mock("@/app/_server/actions/note", () => ({ updateNote, deleteNote: vi.fn() }));
vi.mock("@/app/_server/actions/pgp", () => ({ encryptNoteContent: vi.fn() }));
vi.mock("@/app/_server/actions/xchacha", () => ({ encryptXChaCha: vi.fn() }));
vi.mock("@/app/_server/actions/log/client", () => ({ logClientAudit: vi.fn() }));
vi.mock("@/app/_hooks/useLiveSession", () => ({ saveDraft, markSaved: vi.fn(), discardDraft: vi.fn() }));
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
    saveDraft.mockReset();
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
    expect(saveDraft).toHaveBeenLastCalledWith("u1", "first, then this, and more");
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
