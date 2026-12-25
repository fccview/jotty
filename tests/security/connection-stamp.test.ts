import { readFileSync } from "fs";
import { createServer, request, type Server } from "http";
import type { AddressInfo } from "net";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONNECTION_HEADER, stampConnection } from "../../connection-stamp";
import { CONNECTION_HEADER as APP_HEADER } from "@/app/_consts/sign-in-limit";

const sourceOf = (...file: string[]) => readFileSync(path.join(__dirname, "..", "..", ...file), "utf-8");

let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    stampConnection(req);
    res.end(String(req.headers[CONNECTION_HEADER]));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(() => {
  server.close();
});

describe("the connection header", () => {
  it("is always written by the server, whatever a visitor sends", async () => {
    const seen = await new Promise<string>((resolve, reject) => {
      request(
        {
          port: (server.address() as AddressInfo).port,
          host: "127.0.0.1",
          headers: { "X-Jotty-Connection": ["203.0.113.7", "203.0.113.8"] },
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve(body));
        },
      )
        .on("error", reject)
        .end();
    });

    expect(seen).toBe("127.0.0.1");
  });

  it("has the same name in the app and in the server", () => {
    expect(APP_HEADER).toBe(CONNECTION_HEADER);
  });

  it("ships with the server, like every file server.js asks for", () => {
    const asked = Array.from(sourceOf("server.js").matchAll(/require\("\.\/([\w-]+)"\)/g), ([, name]) => `${name}.js`);
    expect(asked).toContain("connection-stamp.js");
    asked.forEach((file) => expect(sourceOf("scripts", "postbuild.js")).toContain(`"${file}"`));
  });
});
