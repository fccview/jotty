import path from "node:path";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { WebSocketServer, WebSocket } from "ws";
import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { toBase64 } from "lib0/buffer";
import { isUuid } from "@/app/_consts/identity";
import { Modes, PermissionTypes } from "@/app/_types/enums";
import { LiveType, type LiveMessage } from "@/app/_types/live";
import { grepFindFileByUuid } from "@/app/_utils/grep-utils";
import { extractYamlMetadata } from "@/app/_utils/yaml-metadata-utils";
import { isEncrypted } from "@/app/_utils/encryption-utils";
import { readSessionMeta, readSessions } from "@/app/_server/actions/session/store";
import { isSessionRefused } from "@/app/_utils/session-age";
import { canReachFile } from "@/app/_server/actions/share/access";
import { modeDir } from "@/app/_server/actions/share/mode-dir";
import { spotFor } from "@/app/_server/actions/share/sighting";
import { lockOf } from "@/app/_server/actions/lib/unstamped";
import { isPathUuid } from "@/app/_server/actions/lib/read-only";
import { runQueued } from "@/app/_server/actions/lib/concurrency";
import { openReplica, sweepReplicas, type Replica } from "@/app/_server/actions/live/replica";

const HEARTBEAT_MS = 30000;
const RECHECK_MS = 5000;
const FIELD = "default";
const CLOSE_REFUSED = 1008;
const CLOSE_INTERNAL = 1011;
const DEV = process.env.NODE_ENV !== "production";

class LiveRefusal extends Error {}

interface Client {
  actor: string;
  sessionId: string;
  alive: boolean;
  checked: number;
  clientId?: number;
}

interface Room {
  uuid: string;
  door: string;
  doc: Y.Doc;
  awareness: Awareness;
  markdown: string;
  clients: Map<WebSocket, Client>;
  initializer?: WebSocket;
  replica: Replica | null;
}

type AwarenessChange = { added: number[]; updated: number[]; removed: number[] };

const rooms = new Map<string, Room>();
const closing = new Map<string, Promise<void>>();
const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });

const COLOURS = ["#2563eb", "#be185d", "#047857", "#b45309", "#7c3aed"];

const liveColour = (username: string) =>
  COLOURS[Array.from(username).reduce((total, char) => total + char.charCodeAt(0), 0) % COLOURS.length];

const sameSite = (origin: string, host = "") => {
  const page = new URL(origin);
  return DEV ? page.hostname === new URL(`http://${host}`).hostname : page.host === host;
};

const send = (socket: WebSocket, message: LiveMessage) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

const relay = (room: Room, message: LiveMessage, origin?: unknown) => {
  room.clients.forEach((_, socket) => {
    if (socket !== origin) send(socket, message);
  });
};

const awarenessMessage = (room: Room, ids: number[]): LiveMessage => ({
  type: LiveType.Awareness,
  data: toBase64(encodeAwarenessUpdate(room.awareness, ids)),
});

const readyMessage = (room: Room, initialize: boolean): LiveMessage => ({
  type: LiveType.Ready,
  snapshot: toBase64(Y.encodeStateAsUpdate(room.doc)),
  initialize,
  markdown: room.markdown,
});

const whereIs = async (uuid: string, actor: string): Promise<string> => {
  const spot = await spotFor(Modes.NOTES, uuid, actor);
  if (!spot) throw new LiveRefusal("Note not found");
  return spot.filePath;
};

const doorFor = async (uuid: string, filePath: string): Promise<string> => {
  const keeper = await grepFindFileByUuid(modeDir(Modes.NOTES), uuid);
  if (!keeper || keeper.filePath === filePath) return uuid;
  return `${uuid}-${createHash("sha256").update(filePath).digest("hex")}`;
};

const readPlain = async (filePath: string) => {
  const { metadata, contentWithoutMetadata } = extractYamlMetadata(
    await fs.readFile(filePath, "utf8"),
  );
  if (metadata.encrypted || isEncrypted(contentWithoutMetadata)) {
    throw new LiveRefusal("Encrypted notes cannot be shared documents");
  }
  return contentWithoutMetadata;
};

const assertCanEdit = async (uuid: string, actor: string, sessionId: string): Promise<string> => {
  if ((await readSessions())[sessionId] !== actor) throw new LiveRefusal("Session ended");
  if (isSessionRefused((await readSessionMeta())[sessionId])) throw new LiveRefusal("Session ended");
  const filePath = await whereIs(uuid, actor);
  if (isPathUuid(uuid) && (await lockOf(filePath))) throw new LiveRefusal("Item is locked");
  if (!(await canReachFile(Modes.NOTES, filePath, actor, PermissionTypes.EDIT))) {
    throw new LiveRefusal("Edit permission revoked");
  }
  await readPlain(filePath);
  return filePath;
};

const assertSameDoor = async (room: Room, { actor, sessionId }: Client): Promise<void> => {
  const filePath = await assertCanEdit(room.uuid, actor, sessionId);
  if ((await doorFor(room.uuid, filePath)) !== room.door) throw new LiveRefusal("Edit permission revoked");
};

const closeSocket = (socket: WebSocket, error: unknown) =>
  socket.close(error instanceof LiveRefusal ? CLOSE_REFUSED : CLOSE_INTERNAL);

const openRoom = async (uuid: string, filePath: string): Promise<Room> => {
  const door = await doorFor(uuid, filePath);
  const existing = rooms.get(door);
  if (existing) return existing;
  await closing.get(door);
  const contentWithoutMetadata = await readPlain(filePath);
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  awareness.setLocalState(null);
  const room: Room = {
    uuid,
    door,
    doc,
    awareness,
    markdown: contentWithoutMetadata,
    clients: new Map(),
    replica: null,
  };
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    relay(room, { type: LiveType.Update, data: toBase64(update) }, origin);
  });
  awareness.on("update", (change: AwarenessChange, origin: unknown) => {
    const ids = [...change.added, ...change.updated, ...change.removed];
    relay(room, awarenessMessage(room, ids), origin);
  });
  try {
    room.replica = await openReplica(door, doc, awareness, () => promote(room));
  } catch (error) {
    awareness.destroy();
    doc.destroy();
    throw error;
  }
  rooms.set(door, room);
  return room;
};

const canSeed = (room: Room) => !room.replica || room.replica.seeder;

const promote = (room: Room) => {
  const next = room.clients.keys().next().value;
  if (!next || room.initializer || room.doc.getXmlFragment(FIELD).length || !canSeed(room)) return;
  room.initializer = next;
  send(next, readyMessage(room, true));
};

const cursorUpdate = (room: Room, socket: WebSocket, client: Client, data: string) => {
  const decoder = decoding.createDecoder(Buffer.from(data, "base64"));
  if (decoding.readVarUint(decoder) !== 1) throw new LiveRefusal("Invalid awareness update");
  const id = decoding.readVarUint(decoder);
  const clock = decoding.readVarUint(decoder);
  const state = JSON.parse(decoding.readVarString(decoder)) as Record<string, unknown> | null;
  if (client.clientId !== undefined && client.clientId !== id) {
    throw new LiveRefusal("Awareness identity changed");
  }
  room.clients.forEach((other, peer) => {
    if (peer !== socket && other.clientId === id) throw new LiveRefusal("Awareness identity in use");
  });
  client.clientId = id;
  if (state) state.user = { name: client.actor, color: liveColour(client.actor) };
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint(encoder, id);
  encoding.writeVarUint(encoder, clock);
  encoding.writeVarString(encoder, JSON.stringify(state));
  applyAwarenessUpdate(room.awareness, encoding.toUint8Array(encoder), socket);
};

const attach = (socket: WebSocket, room: Room, uuid: string, actor: string, sessionId: string) => {
  const client: Client = { actor, sessionId, alive: true, checked: Date.now() };
  room.clients.set(socket, client);
  const initialize =
    room.doc.getXmlFragment(FIELD).length === 0 && !room.initializer && canSeed(room);
  if (initialize) room.initializer = socket;
  send(socket, readyMessage(room, initialize));
  send(socket, awarenessMessage(room, Array.from(room.awareness.getStates().keys())));
  socket.on("pong", () => { client.alive = true; });
  socket.on("message", (bytes: Buffer) => {
    void runQueued(`live-message:${uuid}`, async () => {
      if (!room.clients.has(socket)) return;
      if (Date.now() - client.checked > RECHECK_MS) {
        await assertSameDoor(room, client);
        client.checked = Date.now();
      }
      const message = JSON.parse(bytes.toString()) as LiveMessage;
      if (!("data" in message) || typeof message.data !== "string") {
        throw new LiveRefusal("Invalid collaboration message");
      }
      if (message.type === LiveType.Update) {
        Y.applyUpdate(room.doc, Buffer.from(message.data, "base64"), socket);
      } else if (message.type === LiveType.Awareness) {
        cursorUpdate(room, socket, client, message.data);
      } else {
        throw new LiveRefusal("Unknown collaboration message");
      }
    }).catch((error) => {
      console.error("[live] closing socket:", error);
      closeSocket(socket, error);
    });
  });
  socket.on("error", (error) => {
    console.error("[live] socket failed:", error);
    socket.close();
  });
  socket.on("close", () => {
    room.clients.delete(socket);
    if (client.clientId !== undefined) {
      removeAwarenessStates(room.awareness, [client.clientId], socket);
    }
    if (room.initializer === socket) {
      room.initializer = undefined;
      promote(room);
    }
    if (!room.clients.size && rooms.get(room.door) === room) {
      rooms.delete(room.door);
      if (room.replica) {
        const done: Promise<void> = room.replica.close().finally(() => {
          if (closing.get(room.door) === done) closing.delete(room.door);
        });
        closing.set(room.door, done);
      }
      room.awareness.destroy();
      room.doc.destroy();
    }
  });
};

export const liveUpgrade = (
  req: import("node:http").IncomingMessage,
  socket: import("node:stream").Duplex,
  head: Buffer,
  actor: string,
  sessionId: string,
) => {
  let uuid: string;
  try {
    uuid = new URL(req.url || "/", "http://jotty").pathname.split("/")[2];
    if (!isUuid(uuid) || (req.headers.origin && !sameSite(req.headers.origin, req.headers.host))) {
      socket.destroy();
      return;
    }
  } catch (error) {
    console.error("[live] invalid upgrade URL:", error);
    socket.destroy();
    return;
  }
  void runQueued(`live-open:${uuid}`, async () => {
    try {
      const filePath = await assertCanEdit(uuid, actor, sessionId);
      const room = await openRoom(uuid, filePath);
      wss.handleUpgrade(req, socket, head, (ready) => attach(ready, room, uuid, actor, sessionId));
    } catch (error) {
      if (!(error instanceof LiveRefusal)) throw error;
      wss.handleUpgrade(req, socket, head, (ready) => ready.close(CLOSE_REFUSED));
    }
  }).catch((error) => {
    console.error("[live] upgrade failed:", error);
    socket.destroy();
  });
};

export const liveRecheck = () =>
  Promise.all(
    Array.from(rooms.values()).flatMap((room) =>
      Array.from(room.clients.entries()).map(async ([socket, client]) => {
        try {
          await assertSameDoor(room, client);
          client.checked = Date.now();
        } catch (error) {
          console.error("[live] evicting client:", error);
          closeSocket(socket, error);
        }
      }),
    ),
  );

setInterval(() => {
  void liveRecheck();
  sweepReplicas().catch((error) => console.error("[live] replica sweep failed:", error));
  rooms.forEach((room) => room.clients.forEach((client, socket) => {
    if (!client.alive) socket.terminate();
    else {
      client.alive = false;
      socket.ping();
    }
  }));
}, HEARTBEAT_MS).unref();
