import { createServer, request, type IncomingMessage, type Server } from "http";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBodyBouncer } from "../../body-bouncer";

const LIMIT = 64 * 1024;
let server: Server;

beforeAll(async () => {
  const letsBodyIn = createBodyBouncer({
    hasSession: (req: IncomingMessage) => req.headers.cookie === "session=good",
    readUsers: () => [{ username: "alice", apiKey: "ck_good" }, { username: "bob" }],
    limit: LIMIT,
  });
  server = createServer((req, res) => {
    if (!letsBodyIn(req, res)) return;
    let size = 0;
    req.on("error", () => {});
    req.on("data", (chunk) => (size += chunk.length));
    req.on("end", () => res.end(String(size)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const send = (size: number, chunked: boolean, headers: Record<string, string> = {}) =>
  new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = request(
      {
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        method: "POST",
        headers: { ...headers, ...(chunked ? { "transfer-encoding": "chunked" } : { "content-length": size }) },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode, body }));
      },
    );
    req.on("error", reject);
    const piece = Buffer.alloc(16 * 1024);
    for (let left = size; left > 0; left -= piece.length) req.write(piece.subarray(0, Math.min(left, piece.length)));
    req.end();
  });

describe.each([
  ["declared", false],
  ["chunked", true],
])("large %s bodies", (_name, chunked) => {
  it("lets a stranger send a small one", async () => {
    expect(await send(LIMIT, chunked)).toEqual({ status: 200, body: String(LIMIT) });
  });

  it("refuses a large one from a stranger", async () => {
    expect((await send(LIMIT + 1, chunked)).status).toBe(413);
    expect((await send(LIMIT + 1, chunked, { "x-api-key": "ck_bad" })).status).toBe(413);
  });

  it("lets signed in people and API keys through whole", async () => {
    const size = LIMIT * 4;
    expect((await send(size, chunked, { cookie: "session=good" })).body).toBe(String(size));
    expect((await send(size, chunked, { "x-api-key": "ck_good" })).body).toBe(String(size));
  });
});
