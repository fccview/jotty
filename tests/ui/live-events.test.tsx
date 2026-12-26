// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import type { QuietWsEvent, WsEvent } from "@/app/_types";

const { listAttachments, listeners } = vi.hoisted(() => ({
  listAttachments: vi.fn(),
  listeners: new Set<(event: unknown) => void>(),
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_server/actions/attachments", () => ({
  listAttachments,
  attachTo: vi.fn(),
  deleteAttachment: vi.fn(),
  uploadFile: vi.fn(),
}));
vi.mock("@/app/_providers/AppModeProvider", () => ({ useAppMode: () => ({ appSettings: null }) }));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/app/_providers/WebSocketProvider", () => {
  const subscribe = (handler: (event: unknown) => void) => {
    listeners.add(handler);
    return () => listeners.delete(handler);
  };
  return { useWebSocket: () => ({ subscribe }) };
});
vi.mock("@/app/_hooks/useAttachmentError", () => ({ useAttachmentError: () => String }));
vi.mock("@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal", () => ({
  ConfirmModal: () => null,
}));

import { broadcast } from "@/app/_server/actions/ws/broadcast";
import { useFileManager } from "@/app/_hooks/useFileManager";
import { isAbout } from "@/app/_utils/ws-audience";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MINE = "3F2C1A90-1111-4222-8333-9a8b7c6d5e4f";
const THEIRS = "00000000-1111-4222-8333-123456789abc";
const TYPES: WsEvent["type"][] = [
  "checklist",
  "note",
  "category",
  "settings",
  "sharing",
  "notification",
  "relations",
  "attachments",
];

const sent: QuietWsEvent[] = [];
let root: Root;

const emit = async (event: Parameters<typeof broadcast>[0]) => {
  await broadcast(event);
  await act(async () => listeners.forEach((handler) => handler(JSON.parse(JSON.stringify(sent.at(-1))))));
};

const Panel = () => {
  useFileManager(MINE);
  return null;
};

describe("live events", () => {
  beforeEach(() => {
    sent.length = 0;
    listeners.clear();
    listAttachments.mockReset().mockResolvedValue({ success: true, data: [] });
    globalThis.__jottyBroadcast = (event) => sent.push(event);
    root = createRoot(document.createElement("div"));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    globalThis.__jottyBroadcast = undefined;
  });

  it.each(TYPES)("sends a %s event with a short id and no name", async (type) => {
    await broadcast({ type, action: "updated", entityId: MINE, username: "alice" });

    expect(sent).toEqual([{ type, action: "updated", entityId: "7c6d5e4f" }]);
  });

  it("keeps the recipient, and adds no id where there was none", async () => {
    await broadcast({ type: "settings", action: "updated", username: "alice", recipient: "alice" });

    expect(sent).toEqual([{ type: "settings", action: "updated", recipient: "alice" }]);
  });

  it("still lets an open item recognise itself", async () => {
    await broadcast({ type: "checklist", action: "updated", entityId: MINE, username: "alice" });

    expect(isAbout(sent[0], MINE)).toBe(true);
    expect(isAbout(sent[0], MINE.toLowerCase())).toBe(true);
    expect(isAbout(sent[0], THEIRS)).toBe(false);
    expect(isAbout({}, MINE)).toBe(false);
  });

  it("reloads a file list for its own item only", async () => {
    await act(async () => root.render(<Panel />));
    listAttachments.mockClear();

    await emit({ type: "attachments", action: "updated", entityId: THEIRS, username: "bob" });
    expect(listAttachments).not.toHaveBeenCalled();

    await emit({ type: "attachments", action: "updated", entityId: MINE.toLowerCase(), username: "alice" });
    expect(listAttachments).toHaveBeenCalledTimes(1);
  });
});
