import { EventEmitter } from "node:events";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookupMock = vi.hoisted(() => vi.fn());
const requestMock = vi.hoisted(() => vi.fn());

vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));
vi.mock("node:http", () => ({ default: { request: requestMock } }));
vi.mock("node:https", () => ({ default: { request: requestMock } }));

import { fetchReadableSource, SourceFetchError } from "@/app/_utils/second-brain/url";

interface ResponseSpec {
  status?: number;
  headers?: Record<string, string>;
  chunks?: Buffer[];
}

let planned: ResponseSpec[] = [];
let requests: Record<string, any>[] = [];

const queueResponse = (spec: ResponseSpec) => {
  planned.push(spec);
};

const installRequestMock = () => {
  requestMock.mockImplementation((options: Record<string, any>, callback: (res: any) => void) => {
    requests.push(options);
    const spec = planned.shift() || { status: 500, headers: {}, chunks: [] };
    const request = new EventEmitter() as any;
    request.setTimeout = vi.fn();
    request.destroy = vi.fn((error?: Error) => {
      if (error) request.emit("error", error);
    });
    request.end = vi.fn(() => {
      const response = new EventEmitter() as any;
      response.statusCode = spec.status ?? 200;
      response.headers = spec.headers ?? {};
      response.resume = vi.fn();
      response.destroy = vi.fn();
      callback(response);
      queueMicrotask(() => {
        for (const chunk of spec.chunks ?? []) response.emit("data", chunk);
        response.emit("end");
      });
    });
    return request;
  });
};

beforeEach(() => {
  planned = [];
  requests = [];
  lookupMock.mockReset();
  lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  requestMock.mockReset();
  installRequestMock();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("second brain source fetching", () => {
  it("pins the connection to the address returned by the validating lookup", async () => {
    lookupMock
      .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
      .mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    queueResponse({
      headers: { "content-type": "text/plain" },
      chunks: [Buffer.from("Pinned body")],
    });

    const page = await fetchReadableSource("https://example.com/page");

    expect(page.text).toContain("Pinned body");
    expect(lookupMock).toHaveBeenCalledTimes(1);
    expect(requests[0].lookup).toBeTypeOf("function");
    const lookup = requests[0].lookup as (
      host: string,
      options: { all: true },
      callback: (error: null, addresses: { address: string; family: number }[]) => void,
    ) => void;
    const callback = vi.fn();
    lookup("example.com", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, [{ address: "93.184.216.34", family: 4 }]);
  });

  it("strips IPv6 brackets for connection setup but keeps the Host header", async () => {
    queueResponse({
      headers: { "content-type": "text/plain" },
      chunks: [Buffer.from("IPv6 body")],
    });

    await fetchReadableSource("http://[2001:4860:4860::8888]/page");

    expect(requests[0].hostname).toBe("2001:4860:4860::8888");
    expect(requests[0].headers.host).toBe("[2001:4860:4860::8888]");
  });

  it("rejects private IPv6 literals before making a request", async () => {
    await expect(fetchReadableSource("http://[::1]/")).rejects.toBeInstanceOf(SourceFetchError);
    await expect(fetchReadableSource("http://[::ffff:169.254.169.254]/")).rejects.toBeInstanceOf(
      SourceFetchError,
    );
    await expect(fetchReadableSource("http://[fe90::1]/")).rejects.toBeInstanceOf(SourceFetchError);
    await expect(fetchReadableSource("http://[febf::1]/")).rejects.toBeInstanceOf(SourceFetchError);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("decodes compressed HTML before extracting readable text", async () => {
    const html = "<html><head><title>Compressed</title></head><body><article>Readable gzip body.</article></body></html>";
    const compressed = gzipSync(Buffer.from(html));
    queueResponse({
      headers: { "content-type": "text/html", "content-encoding": "gzip" },
      chunks: [compressed.subarray(0, 10), compressed.subarray(10)],
    });

    const page = await fetchReadableSource("https://example.com/compressed");

    expect(page.title).toBe("Compressed");
    expect(page.text).toContain("Readable gzip body.");
  });

  it("bounds decompressed output even when the compressed body is small", async () => {
    const compressed = gzipSync(Buffer.alloc(2 * 1024 * 1024 + 1, 65));
    queueResponse({
      headers: { "content-type": "text/html", "content-encoding": "gzip" },
      chunks: [compressed],
    });

    await expect(fetchReadableSource("https://example.com/bomb")).rejects.toThrow("larger than 2 MB");
  });

  it("escapes fetched plain text before returning it for storage", async () => {
    queueResponse({
      headers: { "content-type": "text/plain" },
      chunks: [
        Buffer.from("<style>body{display:none}</style>Hello ![pixel](https://tracker.example/pixel.gif)"),
      ],
    });

    const page = await fetchReadableSource("https://example.com/plain");

    expect(page.text).toContain("&lt;style&gt;");
    expect(page.text).not.toContain("<style>");
    expect(page.text).toContain("!\\[pixel](https://tracker.example/pixel.gif)");
    expect(page.text).not.toContain("![pixel](");
  });
});
