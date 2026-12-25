// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AddressInfo, Socket } from "node:net";
import { WebSocket as Wire } from "ws";
import * as Y from "yjs";
import type { Editor } from "@tiptap/react";
import { fromBase64, toBase64 } from "lib0/buffer";
import { LiveType } from "@/app/_types/live";
import { LIVE_LINEAGE } from "@/app/_hooks/useLiveSession";
import type { Note } from "@/app/_types";

const UUID = "8b3e4d6a-ac5f-4e70-9b32-4d5e6f708192";

const mockFind = vi.fn();
const { updateNote } = vi.hoisted(() => ({ updateNote: vi.fn() }));

vi.mock("fs/promises", () => vi.importActual("fs/promises"));
vi.mock("node:fs/promises", () => vi.importActual("node:fs/promises"));
vi.unmock("unified");
vi.unmock("unist-util-visit");
vi.unmock("js-beautify");
vi.unmock("@/app/_utils/markdown-utils");
vi.mock("@/app/_server/actions/share/access", () => ({ canReachFile: async () => true }));
vi.mock("@/app/_server/actions/session/store", () => ({
  readSessions: async () => ({ ada: "ada", ben: "ben" }),
  readSessionMeta: async () => ({}),
}));
vi.mock("@/app/_server/actions/lib/unstamped", () => ({ lockOf: async () => null }));
vi.mock("@/app/_utils/grep-utils", () => ({ grepFindFileByUuid: (...args: unknown[]) => mockFind(...args) }));
vi.mock("@/app/_server/actions/share/sighting", () => ({ spotFor: (...args: unknown[]) => mockFind(...args) }));

vi.mock("next/navigation", () => {
  const router = { push: () => {}, replace: () => {} };
  const params = { get: () => null };
  return { useRouter: () => router, useSearchParams: () => params };
});
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_providers/AppModeProvider", () => ({
  useAppMode: () => ({ user: { username: "ben" }, appSettings: null, tagsIndex: {}, usersPublicData: [] }),
}));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
const autosaving = vi.hoisted(() => ({ on: false }));
vi.mock("@/app/_hooks/settings/useQuickSetting", () => ({ useQuickValue: () => autosaving.on }));
vi.mock("@/app/_hooks/useShortcuts", () => ({ useShortcuts: () => {} }));
vi.mock("@/app/_hooks/useShortcutBindings", () => ({ useShortcutBindings: () => ({ bindings: {} }) }));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/TipTap/EditorHooks/useFileUpload", () => ({
  useFileUpload: () => ({ isUploading: false }),
}));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/TipTap/Toolbar/TipTapToolbar", () => ({
  TiptapToolbar: () => null,
}));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/TipTap/VisualEditor", () => ({
  VisualEditor: ({ editor }: { editor: Editor | null }) => {
    bens.editor = editor;
    return null;
  },
}));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/TipTap/FloatingMenu/BubbleMenu", () => ({
  BubbleMenu: () => null,
}));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/Table/CompactTableToolbar", () => ({
  CompactTableToolbar: () => null,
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
vi.mock("@/app/_providers/PermissionsProvider", () => ({
  usePermissions: () => ({ permissions: { canEdit: true } }),
}));
vi.mock("@/app/_hooks/useMinimalMode", () => ({ useMinimalMode: () => false }));
vi.mock("@/app/_server/actions/note", () => ({ updateNote, deleteNote: vi.fn() }));
vi.mock("@/app/_server/actions/pgp", () => ({ encryptNoteContent: vi.fn() }));
vi.mock("@/app/_server/actions/xchacha", () => ({ encryptXChaCha: vi.fn() }));
vi.mock("@/app/_server/actions/log/client", () => ({ logClientAudit: vi.fn() }));
vi.mock("@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal", () => ({
  ConfirmModal: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

const wires: Wire[] = [];
const adas: Wire[] = [];
let online = true;

let atReady: ((wire: Wire, initialize: boolean) => void) | null = null;

class BensWire extends Wire {
  constructor(url: string) {
    super(online ? `${url}?who=ben` : "ws://127.0.0.1:1");
    wires.push(this);
    this.on("error", () => {});
    this.on("message", (bytes) => {
      const message = JSON.parse(bytes.toString());
      if (message.type === LiveType.Ready) atReady?.(this, message.initialize);
    });
  }
}

let server: http.Server;
let port: number;
let dir: string;
let notePath: string;
let host: HTMLElement;
let root: Root;
const bens: { editor: Editor | null } = { editor: null };

const write = (body: string) => fs.writeFileSync(notePath, `---\nuuid: ${UUID}\n---\n${body}`);

const until = async (met: () => boolean, label: string) => {
  for (let left = 300; left > 0; left -= 1) {
    if (met()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`never happened: ${label}`);
};

const textOf = (doc: Y.Doc) =>
  doc.getXmlFragment("default").toString().replace(/<[^>]+>/g, "\n").split("\n").filter(Boolean).join("\n");

const startServer = async () => {
  vi.resetModules();
  const room = await import("@/app/_server/actions/live/room");
  server = http.createServer();
  server.on("upgrade", (req, socket, head) => {
    const who = req.url?.includes("who=ben") ? "ben" : "ada";
    delete req.headers.origin;
    room.liveUpgrade(req, socket as Socket, head, who, who);
  });
  await new Promise<void>((done) => server.listen(port || 0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
};

const stopServer = async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
};

const paragraphOf = (line: string) => {
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(line)]);
  return paragraph;
};

const joinAda = async (doc = new Y.Doc(), refill?: string[], stamps = true) => {
  const socket = new Wire(`ws://127.0.0.1:${port}/_live/${UUID}`);
  adas.push(socket);
  let joined = false;
  const share = (update: Uint8Array, origin: unknown) => {
    if (origin !== socket && socket.readyState === Wire.OPEN) {
      socket.send(JSON.stringify({ type: LiveType.Update, data: toBase64(update) }));
    }
  };
  socket.on("message", (bytes) => {
    const message = JSON.parse(bytes.toString());
    if (message.type === LiveType.Update) Y.applyUpdate(doc, fromBase64(message.data), socket);
    if (message.type !== LiveType.Ready) return;
    const fragment = doc.getXmlFragment("default");
    const room = new Y.Doc();
    Y.applyUpdate(room, fromBase64(message.snapshot));
    const lineage = doc.getMap(LIVE_LINEAGE);
    const sameStory = Array.from(room.getMap(LIVE_LINEAGE).keys()).some((key) => lineage.has(key));
    if (message.initialize && !sameStory) {
      doc.transact(() => {
        fragment.delete(0, fragment.length);
        doc.getMap(LIVE_LINEAGE).clear();
      }, socket);
    }
    Y.applyUpdate(doc, fromBase64(message.snapshot), socket);
    doc.on("update", share);
    if (message.initialize) {
      if (stamps) doc.getMap(LIVE_LINEAGE).set(crypto.randomUUID(), true);
      fragment.insert(0, (refill || message.markdown.split("\n\n")).map(paragraphOf));
      share(Y.encodeStateAsUpdate(doc), null);
    }
    joined = true;
  });
  await until(() => joined, "ada joins");
  const add = (line: string) => {
    const fragment = doc.getXmlFragment("default");
    fragment.insert(fragment.length, [paragraphOf(line)]);
  };
  return { socket, doc, add, share };
};

const openBen = async (first = "hello") => {
  const { TiptapEditor } = await import("@/app/_components/FeatureComponents/Notes/Parts/TipTap/TipTapEditor");
  const Ben = () => {
    const [content, setContent] = useState(first);
    return createElement(TiptapEditor, {
      content,
      collaborationUuid: UUID,
      onChange: setContent,
      onRemoteChange: setContent,
    });
  };
  root.render(createElement(Ben));
  await until(() => lines().includes(first), "ben sees the text");
};

const lines = (): string[] => {
  const found: string[] = [];
  bens.editor?.state.doc.forEach((node) => found.push(node.textContent));
  return found;
};

const warned = () => Boolean(host.querySelector('[role="alert"]'));
const connected = () => Boolean(host.querySelector('[role="status"]')?.textContent?.includes("live.currentlyEditing"));
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const benTypes = (text: string) => bens.editor!.commands.insertContentAt(bens.editor!.state.doc.content.size - 1, text);

const cutTheLine = async (...others: Wire[]) => {
  online = false;
  wires.forEach((wire) => wire.terminate());
  others.forEach((wire) => wire.terminate());
  await until(() => !connected(), "ben notices");
  await pause();
};

const mendTheLine = async () => {
  online = true;
  await until(connected, "ben is back");
  await pause(400);
};

beforeEach(async () => {
  autosaving.on = false;
  atReady = null;
  vi.mocked(console.error).mockClear();
  wires.length = 0;
  online = true;
  port = 0;
  bens.editor = null;
  localStorage.clear();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "jotty-reconnect-"));
  notePath = path.join(dir, "note.md");
  write("hello");
  mockFind.mockResolvedValue({ filePath: notePath });
  await startServer();
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`http://127.0.0.1:${port}/`);
  vi.stubGlobal("WebSocket", BensWire);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

const liveErrors = () =>
  vi.mocked(console.error).mock.calls.filter(([line]) => String(line).includes("[live] invalid server message"));

afterEach(async () => {
  expect(liveErrors()).toEqual([]);
  online = false;
  root.unmount();
  [...wires, ...adas.splice(0)].forEach((wire) => wire.terminate());
  await stopServer();
  host.remove();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

describe("coming back after the line was cut for everybody", () => {
  const bothOnline = async () => {
    const ada = await joinAda();
    await openBen();
    return ada;
  };

  it("keeps what one typed when nobody changed the note", async () => {
    await cutTheLine((await bothOnline()).socket);
    benTypes(" word");

    const ada = await joinAda();
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello word"]);
    await until(() => textOf(ada.doc) === "hello word", "ada gets the word");
  });

  it("keeps it after a server restart", async () => {
    const first = await bothOnline();
    online = false;
    first.socket.terminate();
    wires.forEach((wire) => wire.terminate());
    await stopServer();
    await until(() => !connected(), "ben notices");
    benTypes(" word");
    await startServer();

    const ada = await joinAda();
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello word"]);
    await until(() => textOf(ada.doc) === "hello word", "ada gets the word");
  });

  it("keeps it when it was already saved to the file but the room opened before that", async () => {
    await cutTheLine((await bothOnline()).socket);
    benTypes(" word");
    const ada = await joinAda();
    write("hello word");
    const { markSaved } = await import("@/app/_hooks/useLiveSession");
    markSaved(UUID, "hello word");
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello word"]);
    await until(() => textOf(ada.doc) === "hello word", "ada gets the word");
  });

  it("keeps it when the other person had typed before the line went", async () => {
    const first = await bothOnline();
    first.add("from ada");
    await until(() => lines().length === 2, "ben sees ada's line");
    await cutTheLine(first.socket);
    benTypes(" word");

    write("hello\n\nfrom ada");
    await joinAda();
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello", "from ada word"]);
  });

  it("keeps it when ben is the first one back", async () => {
    await cutTheLine((await bothOnline()).socket);
    benTypes(" word");

    await mendTheLine();
    const ada = await joinAda();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello word"]);
    await until(() => textOf(ada.doc) === "hello word", "ada gets the word");
  });

  it("still warns when somebody did change the note", async () => {
    await cutTheLine((await bothOnline()).socket);
    benTypes(" word");

    const ada = await joinAda();
    ada.add("from ada");
    await pause();
    await mendTheLine();

    expect(warned()).toBe(true);
    expect(lines()).toEqual(["hello", "from ada"]);
    expect(textOf(ada.doc)).toBe("hello\nfrom ada");
  });

  it("leaves no extra line when ben is back before the other person has sent anything", async () => {
    await cutTheLine((await bothOnline()).socket);

    await mendTheLine().catch(() => {});
    await pause(400);

    expect(lines()).toEqual(["hello"]);
  });
});

describe("the other person keeps their tab open and is first back", () => {
  const SEED = ["one", "two", "three"];

  const cutAfter = async (edit: () => void) => {
    write(SEED.join("\n\n"));
    const ada = await joinAda();
    await openBen("one");
    const gone = new Promise((done) => ada.socket.once("close", done));
    await cutTheLine(ada.socket);
    await gone;
    ada.doc.off("update", ada.share);
    edit();
    await pause();
    return ada;
  };

  const oldLine = () => benTypes(" ben");
  const newLine = () => bens.editor!.commands.insertContentAt(bens.editor!.state.doc.content.size, { type: "paragraph", content: [{ type: "text", text: "ben" }] });
  const deletedLine = () => bens.editor!.commands.deleteRange({ from: 5, to: 10 });

  it.each([
    ["words in an old line", oldLine, ["one", "two", "three ben"]],
    ["a new line", newLine, ["one", "two", "three", "ben"]],
    ["a deleted line", deletedLine, ["one", "three"]],
  ])("keeps %s", async (_, edit, expected) => {
    const ada = await cutAfter(edit);

    await joinAda(ada.doc);
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(expected);
    await until(() => textOf(ada.doc) === expected.join("\n"), "ada gets it");
  });

  it("keeps them after a server restart", async () => {
    const ada = await cutAfter(oldLine);
    await stopServer();
    await startServer();

    await joinAda(ada.doc);
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["one", "two", "three ben"]);
    await until(() => textOf(ada.doc) === "one\ntwo\nthree ben", "ada gets it");
  });

  it("warns when the note changed meanwhile", async () => {
    const ada = await cutAfter(oldLine);
    write("one\n\ntwo\n\nthree\n\nfrom ada");

    await joinAda(ada.doc);
    await mendTheLine();

    expect(warned()).toBe(true);
    expect(lines()).toEqual(["one", "two", "three", "from ada"]);
  });
});

describe("a room seeded by a page from before the update", () => {
  const SEED = ["one", "two"];
  const oldPage = (doc?: Y.Doc) => joinAda(doc, undefined, false);

  const bothOnline = async () => {
    write(SEED.join("\n\n"));
    const old = await oldPage();
    await openBen("one");
    await until(() => lines().length === 2, "ben sees both lines");
    return old;
  };

  it("keeps the text on both sides when only the new page was cut", async () => {
    const old = await bothOnline();

    for (let drop = 0; drop < 2; drop += 1) {
      await cutTheLine();
      await mendTheLine();
    }

    expect(lines()).toEqual(SEED);
    expect(textOf(old.doc)).toBe("one\ntwo");
  });

  it("keeps what the new page typed while it was cut", async () => {
    const old = await bothOnline();

    await cutTheLine();
    benTypes(" word");
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["one", "two word"]);
    await until(() => textOf(old.doc) === "one\ntwo word", "the old page gets the word");
  });

  it("keeps everything when the old page sends its first lines late", async () => {
    const old = await bothOnline();
    old.add("from old");
    await until(() => lines().length === 3, "ben sees it");

    await cutTheLine();
    old.add("later");
    await pause();
    await mendTheLine();

    expect(lines()).toEqual([...SEED, "from old", "later"]);
    expect(textOf(old.doc)).toBe("one\ntwo\nfrom old\nlater");
  });

  it("still warns when the old page filled a new room with other text", async () => {
    const old = await bothOnline();
    const gone = new Promise((done) => old.socket.once("close", done));
    await cutTheLine(old.socket);
    await gone;
    old.doc.off("update", old.share);
    benTypes(" word");
    write("one\n\nrewritten");

    old.doc.getXmlFragment("default").delete(0, 2);
    await oldPage(old.doc);
    await mendTheLine();

    expect(warned()).toBe(true);
    expect(lines()).toEqual(["one", "rewritten"]);
  });
});

describe("one person with two tabs", () => {
  const key = `jotty-live-draft:${UUID}`;
  const stored = () => JSON.parse(localStorage.getItem(key)!);

  it("leaves the words of the cut off tab alone when somebody else types", async () => {
    const ada = await joinAda();
    await openBen();
    const offline = { base: "hello", markdown: "hello offline words", shared: "hello" };
    localStorage.setItem(key, JSON.stringify(offline));

    ada.add("from ada");
    await until(() => lines().length === 2, "ben sees ada's line");
    await pause();

    expect(stored()).toEqual(offline);
  });

  it("keeps this tab's draft up with what others type", async () => {
    const ada = await joinAda();
    await openBen();
    benTypes(" word");

    ada.add("from ada");
    await until(() => lines().length === 2, "ben sees ada's line");

    await until(() => stored().markdown.includes("from ada"), "the draft follows");
    expect(stored().shared).toBe(stored().markdown);
  });
});

describe("opening a note", () => {
  it("stays on one live connection when somebody is alone in it", async () => {
    await openBen();
    await pause(4500);

    expect(connected()).toBe(true);
    expect(wires).toHaveLength(1);
  }, 15000);

  it("does not show the text twice when the line drops between joining and the text", async () => {
    const silent = new Wire(`ws://127.0.0.1:${port}/_live/${UUID}`);
    adas.push(silent);
    await new Promise((done) => silent.once("message", done));

    let cut = false;
    atReady = (wire, initialize) => {
      if (!initialize || cut) return;
      const send = wire.send.bind(wire);
      wire.send = ((data: string) => {
        if (cut) return;
        cut = true;
        send(data);
        setTimeout(() => wire.terminate(), 100);
      }) as Wire["send"];
    };
    const { TiptapEditor } = await import("@/app/_components/FeatureComponents/Notes/Parts/TipTap/TipTapEditor");
    root.render(createElement(TiptapEditor, { content: "hello", collaborationUuid: UUID, onChange: () => {} }));
    await until(() => wires.length === 1 && wires[0].readyState === Wire.OPEN, "ben is in");
    await pause();
    const other = joinAda();
    await pause();
    silent.close();
    const ada = await other;

    await until(() => cut && wires.length === 2, "ben comes back");
    await until(connected, "ben is live again");
    await pause(600);

    expect(lines()).toEqual(["hello"]);
    expect(textOf(ada.doc)).toBe("hello");
  }, 15000);
});

describe("saving while the line comes and goes", () => {
  const NOTE = { uuid: UUID, id: "plan", title: "Plan", category: "Home", content: "hello", owner: "ben" } as Note;
  const bensNote: { api: ReturnType<typeof import("@/app/_hooks/useNoteEditor").useNoteEditor> | null } = { api: null };

  const openSaving = async () => {
    const { TiptapEditor } = await import("@/app/_components/FeatureComponents/Notes/Parts/TipTap/TipTapEditor");
    const { useNoteEditor } = await import("@/app/_hooks/useNoteEditor");
    const Ben = () => {
      const [note, setNote] = useState(NOTE);
      const api = useNoteEditor({ note, onUpdate: setNote, onDelete: () => {} });
      bensNote.api = api;
      return createElement(TiptapEditor, {
        content: api.editorContent,
        collaborationUuid: UUID,
        onChange: api.handleEditorContentChange,
        onRemoteChange: api.handleRemoteContentChange,
      });
    };
    root.render(createElement(Ben));
    await until(() => lines().includes("hello"), "ben sees the text");
  };

  const startSaving = async () => {
    const ada = await joinAda();
    await openSaving();

    let resolve: (value: object) => void = () => {};
    updateNote.mockReset().mockReturnValue(new Promise((done) => (resolve = done)));
    bensNote.api!.handleEdit();
    benTypes(" one");
    await pause();
    const saving = bensNote.api!.handleSave();
    await until(() => updateNote.mock.calls.length === 1, "the save leaves");
    benTypes(" two");
    await until(() => textOf(ada.doc) === "hello one two", "ada sees both words");

    const answer = async () => {
      write("hello one");
      resolve({ success: true, data: { ...NOTE, content: "hello one" } });
      await saving;
      await pause();
    };
    return { ada, answer };
  };

  const draft = () => localStorage.getItem(`jotty-live-draft:${UUID}`);

  it("keeps everybody's words when the room stayed open", async () => {
    const { ada, answer } = await startSaving();
    await cutTheLine();
    ada.add("from ada");
    await answer();
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello one two", "from ada"]);
    expect(textOf(ada.doc)).toBe("hello one two\nfrom ada");
    expect(bensNote.api!.editorContent).toContain("from ada");
    expect(bensNote.api!.hasUnsavedChanges).toBe(true);
  });

  it("brings back what was typed after the save when the room was thrown away", async () => {
    const { ada, answer } = await startSaving();
    await cutTheLine(ada.socket);
    await answer();
    await joinAda();
    await mendTheLine();

    expect(warned()).toBe(false);
    expect(lines()).toEqual(["hello one two"]);
    expect(bensNote.api!.hasUnsavedChanges).toBe(true);
  });

  const failWhileCut = async () => {
    autosaving.on = true;
    const ada = await joinAda();
    await openSaving();
    updateNote.mockReset().mockRejectedValue(new Error("no line"));
    bensNote.api!.handleEdit();
    await cutTheLine(ada.socket);
    ada.doc.off("update", ada.share);
    benTypes(" word");
    await until(() => bensNote.api!.autosaveState === "failed", "the save fails");
    updateNote.mockReset().mockResolvedValue({ success: true, data: NOTE });
    return ada;
  };

  const sentContent = () => (updateNote.mock.calls.at(-1)![0] as FormData).get("content");

  it("tries the failed save again once the line is back", async () => {
    const ada = await failWhileCut();

    await joinAda(ada.doc);
    await mendTheLine();
    await until(() => bensNote.api!.autosaveState === "saved", "the retry lands");

    expect(String(sentContent()).trim()).toBe("hello word");
  });

  const comeBackWarned = async () => {
    const ada = await failWhileCut();
    write("hello\n\nfrom ada");
    await joinAda(ada.doc);
    await mendTheLine();
    await pause(600);
    expect(warned()).toBe(true);
    return ada;
  };

  it("sends nothing after the rejoin when the words were dropped", async () => {
    await comeBackWarned();

    expect(updateNote).not.toHaveBeenCalled();
    expect(bensNote.api!.hasUnsavedChanges).toBe(false);
  });

  it("does not let a retry land on top of the last word somebody else typed", async () => {
    let land: () => void = () => {};
    const slow = new Promise<void>((done) => (land = done));
    const ada = await failWhileCut();
    updateNote.mockReset().mockImplementation(async (formData: FormData) => {
      await slow;
      write(String(formData.get("content")));
      return { success: true, data: NOTE };
    });
    write("hello\n\nfrom ada");
    await joinAda(ada.doc);
    await mendTheLine();
    await pause(600);

    ada.add("last");
    await pause();
    write(textOf(ada.doc).split("\n").join("\n\n"));
    land();
    await pause(400);

    expect(fs.readFileSync(notePath, "utf8")).toContain("last");
  });

  it("does not bring old words back after saying they were dropped", async () => {
    const { ada, answer } = await startSaving();
    await cutTheLine(ada.socket);
    const again = await joinAda();
    again.add("from ada");
    await pause();
    await mendTheLine();

    expect(warned()).toBe(true);
    await answer();

    expect(lines()).toEqual(["hello", "from ada"]);
    expect(draft()).toBeNull();
  });
});
