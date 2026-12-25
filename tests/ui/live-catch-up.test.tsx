// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, Root } from "react-dom/client";

const { refresh, router } = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh } };
});

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/_providers/AppModeProvider", () => {
  const user = { username: "ben" };
  return { useAppMode: () => ({ user }) };
});

import { WebSocketProvider } from "@/app/_providers/WebSocketProvider";
import { useEditorActivityStore } from "@/app/_utils/editor-activity-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event: object) => void) | null = null;
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  close() {}
}

let root: Root;

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const open = () => act(async () => FakeSocket.all.at(-1)!.onopen!());
const drop = () => act(async () => FakeSocket.all.at(-1)!.onclose!({}));

describe("catching up after the connection was lost", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    refresh.mockReset();
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(WebSocketProvider, null, null)));
    await open();
    await wait(1000);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useEditorActivityStore.getState().unregister("note-editor");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("leaves a first connection alone", () => {
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes once it is back", async () => {
    await drop();
    await wait(1000);
    await open();
    await wait(1000);

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("waits while somebody is in the editor", async () => {
    useEditorActivityStore.getState().register("note-editor");
    await drop();
    await wait(1000);
    await open();
    await wait(1000);

    expect(refresh).not.toHaveBeenCalled();
  });

  it("catches up once the last editor closes", async () => {
    await act(async () => useEditorActivityStore.getState().register("note-editor"));
    await drop();
    await wait(1000);
    await open();
    await wait(1000);
    await act(async () => useEditorActivityStore.getState().unregister("note-editor"));
    await wait(1000);

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("holds back when an editor opens just before the catch up", async () => {
    await drop();
    await wait(1000);
    await open();
    await act(async () => useEditorActivityStore.getState().register("note-editor"));
    await wait(1000);
    expect(refresh).not.toHaveBeenCalled();

    await act(async () => useEditorActivityStore.getState().unregister("note-editor"));
    await wait(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps its connection while editors come and go", async () => {
    await act(async () => useEditorActivityStore.getState().register("note-editor"));
    await act(async () => useEditorActivityStore.getState().unregister("note-editor"));
    await wait(1000);

    expect(FakeSocket.all).toHaveLength(1);
  });
});
