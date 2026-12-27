import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createSidecar, startHttp } from "../src/server/http.ts";
import { createSpecSource } from "../src/jotty/spec.ts";
import { createClient } from "../src/jotty/client.ts";
import { API_KEY, makeConfig, serveJotty } from "./helpers.ts";

const TOKEN = "mcp-secret";
const jotty = serveJotty();
let server: ReturnType<typeof startHttp>;

const connect = async (headers: Record<string, string>) => {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), { requestInit: { headers } }),
  );
  return client;
};

beforeAll(() => {
  const config = makeConfig(jotty.url, { apiKey: "" });
  config.server = { ...config.server, port: 0, authToken: TOKEN };
  server = startHttp(
    createSidecar({ config, client: createClient(config.jotty), specs: createSpecSource(60_000), startedAt: Date.now() }),
    config,
  );
});

afterAll(async () => {
  await server.stop();
  await jotty.stop();
});

describe("http transport", () => {
  it("refuses /mcp without the bearer token", async () => {
    const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
  });

  it("refuses a session id presented with a different API key", async () => {
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-api-key": API_KEY } },
    });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(transport);
    const sessionId = transport.sessionId ?? "";

    const hijack = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "x-api-key": "someone-else",
        "mcp-session-id": sessionId,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
    });

    expect(sessionId).not.toBe("");
    expect(hijack.status).toBe(404);
    await client.close();
  });

  it("keeps /health open for orchestrators", async () => {
    const response = await fetch(`http://127.0.0.1:${server.port}/health`);
    expect(response.status).toBe(200);
  });

  it("lists spec-driven tools and calls them with the session's own API key", async () => {
    const client = await connect({ authorization: `Bearer ${TOKEN}`, "x-api-key": API_KEY });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "search",
      "list_notes",
      "get_note",
      "create_note",
      "delete_note",
      "check_checklist_item",
      "sort_checklist_items",
      "create_board_items",
      "update_board_item",
      "assign_agent",
      "set_board_spec",
      "get_task_context",
      "list_agent_tasks",
      "connect_items",
      "list_duplicate_uuids",
      "discover",
      "call_operation",
      "health",
      "mcp_docs",
      "jotty_docs",
    ]);
    const result = await client.callTool({ name: "get_note", arguments: { noteId: "n-1" } });
    expect(result.structuredContent).toMatchObject({ success: true, data: { id: "n-1" } });
    expect(jotty.hits.at(-1)?.apiKey).toBe(API_KEY);
    await client.close();
  });

  it("falls back to built-in tools when the session has no working key", async () => {
    const client = await connect({ authorization: `Bearer ${TOKEN}` });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["discover", "call_operation", "health", "mcp_docs", "jotty_docs"]);
    await client.close();
  });

  it("blames the refused API key when a dedicated tool is called with it", async () => {
    const client = await connect({ authorization: `Bearer ${TOKEN}`, "x-api-key": "ck_revoked" });
    const result = await client.callTool({ name: "get_note", arguments: { noteId: "n-1" } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { kind: "auth", status: 401 } });
    await client.close();
  });

  it("still says so when this Jotty really has no such tool", async () => {
    const client = await connect({ authorization: `Bearer ${TOKEN}`, "x-api-key": API_KEY });
    const result = await client.callTool({ name: "make_coffee", arguments: {} });
    expect(result.structuredContent).toMatchObject({ error: { kind: "unsupported", message: "This Jotty instance has no make_coffee tool." } });
    await client.close();
  });
});
