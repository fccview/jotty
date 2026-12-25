import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AddressInfo, Socket } from "node:net";
import { WebSocket } from "ws";
import { LiveType } from "@/app/_types/live";

const UUID = "8b3e4d6a-ac5f-4e70-9b32-4d5e6f708192";
const PATH_UUID = "8b3e4d6a-ac5f-5e70-9b32-4d5e6f708192";
const OWNER = "alice";
const SESSION = "session-one";

const mockCanReach = vi.fn();
const mockSessions = vi.fn();
const mockSessionMeta = vi.fn();
const mockLock = vi.fn();
const mockFind = vi.fn();
const mockSpot = vi.fn();

vi.mock("fs/promises", () => vi.importActual("fs/promises"));
vi.mock("node:fs/promises", () => vi.importActual("node:fs/promises"));
vi.mock("@/app/_server/actions/share/access", () => ({ canReachFile: (...args: unknown[]) => mockCanReach(...args) }));
vi.mock("@/app/_server/actions/session/store", () => ({
  readSessions: () => mockSessions(),
  readSessionMeta: () => mockSessionMeta(),
}));
vi.mock("@/app/_server/actions/lib/unstamped", () => ({ lockOf: (...args: unknown[]) => mockLock(...args) }));
vi.mock("@/app/_utils/grep-utils", () => ({ grepFindFileByUuid: (...args: unknown[]) => mockFind(...args) }));

vi.mock("@/app/_server/actions/share/sighting", () => ({ spotFor: (...args: unknown[]) => mockSpot(...args) }));

type Room = typeof import("@/app/_server/actions/live/room");

const plainNote = `---\nuuid: ${UUID}\n---\nhello`;
const secretNote = `---\nuuid: ${UUID}\nencrypted: true\n---\nsecret`;

describe("live room", () => {
  let room: Room;
  let server: http.Server;
  let dir: string;
  let notePath: string;
  let sockets: WebSocket[];

  const connect = (id = UUID) =>
    new Promise<{ socket: WebSocket; ready?: Record<string, unknown>; refused?: number; closed: Promise<{ code: number; reason: string }> }>(
      (resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/_live/${id}`);
        sockets.push(socket);
        const closed = new Promise<{ code: number; reason: string }>((done) =>
          socket.on("close", (code, reason) => done({ code, reason: reason.toString() })),
        );
        socket.on("message", (data) => resolve({ socket, ready: JSON.parse(data.toString()), closed }));
        socket.on("close", (code) => resolve({ socket, refused: code, closed }));
        socket.on("error", () => {});
      },
    );

  beforeEach(async () => {
    vi.resetModules();
    sockets = [];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "jotty-live-"));
    notePath = path.join(dir, "note.md");
    fs.writeFileSync(notePath, plainNote);
    mockCanReach.mockReset().mockResolvedValue(true);
    mockSessions.mockReset().mockResolvedValue({ [SESSION]: OWNER });
    mockSessionMeta.mockReset().mockResolvedValue({});
    mockLock.mockReset().mockResolvedValue(null);
    mockFind.mockReset().mockResolvedValue({ filePath: notePath });
    mockSpot.mockReset().mockImplementation(() => mockFind());
    room = await import("@/app/_server/actions/live/room");
    server = http.createServer();
    server.on("upgrade", (req, socket, head) => room.liveUpgrade(req, socket as Socket, head, OWNER, SESSION));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  });

  afterEach(async () => {
    sockets.forEach((socket) => socket.terminate());
    await new Promise((done) => server.close(done));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("admits an editor", async () => {
    const { ready } = await connect();
    expect(ready?.type).toBe(LiveType.Ready);
  });

  it("gives twins a room each", async () => {
    const otherPath = path.join(dir, "other.md");
    fs.writeFileSync(otherPath, plainNote.replace("hello", "other"));
    const first = await connect();
    mockSpot.mockResolvedValue({ filePath: otherPath });
    const second = await connect();
    const third = await connect();

    expect(first.ready?.markdown).toBe("hello");
    expect(second.ready?.markdown).toBe("other");
    expect([first, second, third].map(({ ready }) => ready?.initialize)).toEqual([true, true, false]);
  });

  it.each(["when shares change", "while typing"])("shows out who may only edit the other twin now, %s", async (moment) => {
    const otherPath = path.join(dir, "other.md");
    fs.writeFileSync(otherPath, plainNote.replace("hello", "other"));
    mockSpot.mockResolvedValue({ filePath: otherPath });
    const { socket, closed } = await connect();
    mockSpot.mockResolvedValue({ filePath: notePath });

    if (moment === "when shares change") await room.liveRecheck();
    else {
      const later = Date.now() + 60 * 60 * 1000;
      const clock = vi.spyOn(Date, "now").mockReturnValue(later);
      socket.send(JSON.stringify({ type: LiveType.Update, data: "AAA=" }));
      await closed;
      clock.mockRestore();
    }
    expect((await closed).code).toBe(1008);
  });

  it("stays open when a note is moved", async () => {
    const { socket } = await connect();
    const moved = path.join(dir, "moved.md");
    fs.renameSync(notePath, moved);
    mockFind.mockResolvedValue({ filePath: moved });
    await room.liveRecheck();
    expect(socket.readyState).toBe(WebSocket.OPEN);
  });

  it("refuses someone without edit access", async () => {
    mockCanReach.mockResolvedValue(false);
    expect((await connect()).refused).toBe(1008);
  });

  it("refuses an encrypted note", async () => {
    fs.writeFileSync(notePath, secretNote);
    expect((await connect()).refused).toBe(1008);
  });

  it("refuses a note that does not exist", async () => {
    mockFind.mockResolvedValue(undefined);
    expect((await connect()).refused).toBe(1008);
  });

  it("drops the handshake without refusing when the check itself fails", async () => {
    mockCanReach.mockRejectedValue(new Error("disk on fire"));
    expect((await connect()).refused).toBe(1006);
  });

  it("refuses a join when the note became encrypted under a live room", async () => {
    await connect();
    fs.writeFileSync(notePath, secretNote);
    expect((await connect()).refused).toBe(1008);
  });

  it("evicts a passive client when edit access is revoked", async () => {
    const { closed } = await connect();
    mockCanReach.mockResolvedValue(false);
    await room.liveRecheck();
    expect((await closed).code).toBe(1008);
  });

  it("keeps a client whose access still holds", async () => {
    const { socket } = await connect();
    await room.liveRecheck();
    expect(socket.readyState).toBe(WebSocket.OPEN);
  });

  it("evicts every client when the note becomes encrypted", async () => {
    const first = await connect();
    const second = await connect();
    fs.writeFileSync(notePath, secretNote);
    await room.liveRecheck();
    expect((await first.closed).code).toBe(1008);
    expect((await second.closed).code).toBe(1008);
  });

  it("evicts a client whose session ended", async () => {
    const { closed } = await connect();
    mockSessions.mockResolvedValue({});
    await room.liveRecheck();
    expect((await closed).code).toBe(1008);
  });

  it.each([
    ["went idle past the max age", { lastActivity: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString() }],
    ["is still waiting on MFA", { loginType: "pending-mfa", createdAt: new Date().toISOString() }],
  ])("evicts a client whose session %s", async (_, meta) => {
    const { closed } = await connect();
    mockSessionMeta.mockResolvedValue({ [SESSION]: meta });
    await room.liveRecheck();
    expect((await closed).code).toBe(1008);
  });

  it("evicts a client when the note gets locked", async () => {
    mockFind.mockResolvedValue({ filePath: notePath });
    const { closed } = await connect(PATH_UUID);
    mockLock.mockResolvedValue("locked");
    await room.liveRecheck();
    expect((await closed).code).toBe(1008);
  });

  it("closes with 1011, not 1008, when the permission check itself fails", async () => {
    const { closed } = await connect();
    mockCanReach.mockRejectedValue(new Error("disk on fire"));
    await room.liveRecheck();
    expect((await closed).code).toBe(1011);
  });

  it("evicts a passive client on the heartbeat even when no share event fires", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    vi.resetModules();
    const ticking: Room = await import("@/app/_server/actions/live/room");
    const beat = http.createServer();
    beat.on("upgrade", (req, socket, head) => ticking.liveUpgrade(req, socket as Socket, head, OWNER, SESSION));
    await new Promise<void>((done) => beat.listen(0, "127.0.0.1", done));
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${(beat.address() as AddressInfo).port}/_live/${UUID}`);
      sockets.push(socket);
      const closed = new Promise<{ code: number; reason: string }>((done) =>
        socket.on("close", (code, reason) => done({ code, reason: reason.toString() })),
      );
      await new Promise((ready) => socket.once("message", ready));
      mockCanReach.mockResolvedValue(false);
      await vi.advanceTimersByTimeAsync(30000);
      expect((await closed).code).toBe(1008);
    } finally {
      vi.useRealTimers();
      await new Promise((done) => beat.close(done));
    }
  });
});
