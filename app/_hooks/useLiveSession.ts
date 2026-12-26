"use client";

import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { fromBase64, toBase64 } from "lib0/buffer";
import { uuidv4 } from "lib0/random";
import { LiveStatus, LiveType, type LiveMessage } from "@/app/_types/live";
import { DEV_WS_PORT } from "@/app/_consts/websocket";

const RETRY_MS = 2000;
const JOIN_TIMEOUT_MS = 5000;
const REMOTE = Symbol("remote");
export const LIVE_FIELD = "default";
export const LIVE_LINEAGE = "lineage";

type Draft = { base: string; markdown: string; shared?: string; saved?: string };
type ReadyMessage = Extract<LiveMessage, { type: LiveType.Ready }>;

const draftKey = (uuid: string) => `jotty-live-draft:${uuid}`;
const bases = new Map<string, string>();
const inRoom = new Map<string, string>();
const ownDraft = new Map<string, string>();
const cutOff = new Set<string>();
const rejoinWaiters = new Map<string, Set<() => void>>();

export const onRejoin = (uuid: string, listener: () => void) => {
  const waiters = rejoinWaiters.get(uuid) ?? new Set();
  rejoinWaiters.set(uuid, waiters.add(listener));
  return () => void waiters.delete(listener);
};

const storage = <T>(action: () => T) => {
  try {
    return action();
  } catch (error) {
    console.error("[live] local draft unavailable:", error);
    return null;
  }
};

const sameText = (a: string, b: string) => a.trim() === b.trim();

const readDraft = (uuid: string): Draft | null => {
  const raw = storage(() => localStorage.getItem(draftKey(uuid)));
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw) as Partial<Draft>;
    if (typeof draft.markdown !== "string") return null;
    return {
      base: typeof draft.base === "string" ? draft.base : "",
      markdown: draft.markdown,
      shared: draft.shared,
      saved: draft.saved,
    };
  } catch (error) {
    console.error("[live] unreadable local draft:", error);
    return { base: "", markdown: raw };
  }
};

const dropDraft = (uuid: string) => storage(() => localStorage.removeItem(draftKey(uuid)));

const writeDraft = (uuid: string, draft: Draft) =>
  storage(() => localStorage.setItem(draftKey(uuid), JSON.stringify(draft)));

export const discardDraft = (uuid: string) => {
  bases.delete(uuid);
  inRoom.delete(uuid);
  ownDraft.delete(uuid);
  dropDraft(uuid);
};

export const hasDraft = (uuid: string) => readDraft(uuid) !== null;

export const saveDraft = (uuid: string, markdown: string) => {
  const base = bases.get(uuid);
  if (base === undefined) return;
  const offline = cutOff.has(uuid);
  if (!offline) inRoom.set(uuid, markdown);
  const saved = offline ? readDraft(uuid)?.saved : undefined;
  ownDraft.set(uuid, markdown);
  writeDraft(uuid, { base, markdown, shared: inRoom.get(uuid), saved });
};

export const markShared = (uuid: string, markdown: string) => {
  if (cutOff.has(uuid)) return;
  inRoom.set(uuid, markdown);
  const draft = readDraft(uuid);
  if (!draft || draft.markdown !== ownDraft.get(uuid)) return;
  ownDraft.set(uuid, markdown);
  writeDraft(uuid, { ...draft, markdown, shared: markdown });
};

export const markSaved = (uuid: string, sent: string, written = sent) => {
  bases.set(uuid, written);
  const draft = readDraft(uuid);
  if (!draft) return;
  if (!cutOff.has(uuid) && sameText(draft.markdown, sent)) return void dropDraft(uuid);
  writeDraft(uuid, { ...draft, base: written, saved: written });
};

export const settleDraft = (uuid: string, fileMarkdown: string, canRestore: boolean) => {
  const draft = readDraft(uuid);
  bases.set(uuid, fileMarkdown);
  inRoom.set(uuid, fileMarkdown);
  if (!draft || sameText(draft.markdown, fileMarkdown)) {
    if (draft) dropDraft(uuid);
    return { markdown: fileMarkdown, restored: false, dropped: null };
  }
  const startedHere = [draft.base, draft.shared, draft.saved].some(
    (known) => known !== undefined && sameText(known, fileMarkdown),
  );
  if (canRestore && startedHere) {
    ownDraft.set(uuid, draft.markdown);
    return { markdown: draft.markdown, restored: true, dropped: null };
  }
  dropDraft(uuid);
  return { markdown: fileMarkdown, restored: false, dropped: draft.markdown };
};

const peerNames = (awareness: Awareness) =>
  Array.from(
    new Set(
      Array.from(awareness.getStates().values())
        .map((state) => (state as { user?: { name?: string } }).user?.name)
        .filter((name): name is string => Boolean(name)),
    ),
  );

export const stampLineage = (doc: Y.Doc) => {
  doc.getMap(LIVE_LINEAGE).set(uuidv4(), true);
};

const blockIds = (doc: Y.Doc) =>
  doc
    .getXmlFragment(LIVE_FIELD)
    .toArray()
    .map((block) => {
      const { client, clock } = (block as Y.AbstractType<unknown>)._item!.id;
      return `${client}:${clock}`;
    });

const sharesStory = (doc: Y.Doc, snapshot: Uint8Array) => {
  const room = new Y.Doc();
  Y.applyUpdate(room, snapshot);
  const mine = doc.getMap(LIVE_LINEAGE);
  const stamped = Array.from(room.getMap(LIVE_LINEAGE).keys()).some((key) => mine.has(key));
  const shown = new Set(blockIds(room));
  room.destroy();
  return stamped || blockIds(doc).some((id) => shown.has(id));
};

export const useLiveSession = (uuid: string | undefined, readFile: () => string) => {
  const [session] = useState(() => {
    if (!uuid || typeof window === "undefined") return null;
    const doc = new Y.Doc();
    return { doc, awareness: new Awareness(doc) };
  });
  const [state, setState] = useState({
    status: LiveStatus.Joining,
    initialize: false,
    markdown: "",
    hasContent: false,
    restored: false,
    dropped: null as string | null,
    solo: false,
    held: false,
    generation: 0,
    returns: 0,
    peers: [] as string[],
  });
  const fileRef = useRef(readFile);
  fileRef.current = readFile;
  const resetting = useRef(false);
  const announced = useRef(0);
  const teardown = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!uuid || !session) return;
    clearTimeout(teardown.current);
    const { doc, awareness } = session;
    let socket: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let online = false;
    let joined = false;
    let solo = false;

    const send = (type: LiveType.Update | LiveType.Awareness, bytes: Uint8Array) => {
      if (online && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type, data: toBase64(bytes) }));
      }
    };
    const hasContent = () => doc.getXmlFragment(LIVE_FIELD).length > 0;
    const shareDoc = (update: Uint8Array, origin: unknown) => {
      setState((old) => (old.hasContent === hasContent() ? old : { ...old, hasContent: hasContent() }));
      if (origin !== REMOTE) send(LiveType.Update, update);
    };
    const shareCursor = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
      if ([...added, ...updated, ...removed].includes(doc.clientID)) {
        send(LiveType.Awareness, encodeAwarenessUpdate(awareness, [doc.clientID]));
      }
    };
    const sharePeers = () => setState((old) => ({ ...old, peers: peerNames(awareness) }));
    doc.on("update", shareDoc);
    awareness.on("update", shareCursor);
    awareness.on("change", sharePeers);

    const goSolo = () => {
      if (joined || solo || stopped) return;
      solo = true;
      const settled = settleDraft(uuid, fileRef.current(), true);
      setState((old) => ({ ...old, ...settled, held: false, solo: true, initialize: true, generation: old.generation + 1 }));
    };
    const joinTimer = setTimeout(goSolo, JOIN_TIMEOUT_MS);

    const join = (message: ReadyMessage) => {
      const snapshot = fromBase64(message.snapshot);
      const fresh = !sharesStory(doc, snapshot);
      if (fresh) resetting.current = true;
      doc.transact(() => {
        const fragment = doc.getXmlFragment(LIVE_FIELD);
        const lineage = doc.getMap(LIVE_LINEAGE);
        if (fresh) {
          fragment.delete(0, fragment.length);
          lineage.clear();
        }
        Y.applyUpdate(doc, snapshot);
      }, REMOTE);
      const returned = Number(joined || solo);
      online = true;
      joined = true;
      solo = false;
      clearTimeout(joinTimer);
      cutOff.delete(uuid);
      const held = fresh && !message.initialize;
      const settled = fresh && !held ? settleDraft(uuid, message.markdown, true) : null;
      setState((old) => ({
        ...old,
        ...settled,
        ...(held && { markdown: message.markdown, restored: false }),
        held: fresh ? held : old.held,
        dropped: settled?.dropped ?? old.dropped,
        status: LiveStatus.Live,
        solo: false,
        returns: old.returns + returned,
        initialize: message.initialize,
        hasContent: hasContent(),
        generation: fresh ? old.generation + 1 : old.generation,
        peers: peerNames(awareness),
      }));
      send(LiveType.Update, Y.encodeStateAsUpdate(doc));
      shareCursor({ added: [doc.clientID], updated: [], removed: [] });
    };

    const connect = () => {
      if (stopped) return;
      socket = new WebSocket(
        process.env.NODE_ENV === "development"
          ? `ws://${location.hostname}:${DEV_WS_PORT}/_live/${uuid}`
          : `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/_live/${uuid}`,
      );
      socket.onmessage = (event) => {
        if (stopped) return;
        try {
          const message = JSON.parse(event.data) as LiveMessage;
          if (message.type === LiveType.Ready) {
            join(message);
          } else if (message.type === LiveType.Update) {
            Y.applyUpdate(doc, fromBase64(message.data), REMOTE);
          } else if (message.type === LiveType.Awareness) {
            applyAwarenessUpdate(awareness, fromBase64(message.data), REMOTE);
          }
        } catch (error) {
          console.error("[live] invalid server message:", error);
          socket.close();
        }
      };
      socket.onclose = (event) => {
        online = false;
        if (stopped) return;
        if (joined) cutOff.add(uuid);
        const refused = event.code === 1008;
        setState((old) => ({ ...old, status: refused ? LiveStatus.Refused : LiveStatus.Offline }));
        goSolo();
        stopped = refused;
        if (!refused) timer = setTimeout(connect, RETRY_MS);
      };
    };
    connect();
    return () => {
      stopped = true;
      cutOff.delete(uuid);
      clearTimeout(timer);
      clearTimeout(joinTimer);
      doc.off("update", shareDoc);
      awareness.off("update", shareCursor);
      awareness.off("change", sharePeers);
      socket.close();
      teardown.current = setTimeout(() => {
        awareness.destroy();
        doc.destroy();
      });
    };
  }, [uuid, session]);

  const settled = state.status === LiveStatus.Live && !state.held && (state.initialize || state.hasContent);

  useEffect(() => {
    if (!uuid || !settled || announced.current === state.returns) return;
    announced.current = state.returns;
    rejoinWaiters.get(uuid)?.forEach((listener) => listener());
  }, [uuid, settled, state.returns]);

  if (!session) return null;
  const dismissDropped = () => setState((old) => ({ ...old, dropped: null }));
  const settleShared = (shared: string) => {
    const { markdown, restored, dropped } = settleDraft(uuid!, shared, true);
    setState((old) => ({ ...old, held: false, dropped: dropped ?? old.dropped }));
    return restored ? markdown : null;
  };
  const ready =
    state.solo ||
    (state.status !== LiveStatus.Joining &&
      state.status !== LiveStatus.Refused &&
      (state.initialize || state.hasContent));
  return { ...session, ...state, ready, resetting, dismissDropped, settleShared };
};

export type LiveSession = NonNullable<ReturnType<typeof useLiveSession>>;
