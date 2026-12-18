import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns/promises";
import net from "node:net";
import type { Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { defangMarkdownImages } from "./sanitize";

export class SourceFetchError extends Error {}

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_HTML_CHARS = 256 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;

const _bareHost = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^198\.(1[89])\./,
  /^22[4-9]\./,
];

const _privateV4 = (address: string): boolean =>
  PRIVATE_V4.some((pattern) => pattern.test(address));

const _ipv6Groups = (address: string): number[] | null => {
  let input = address.toLowerCase();
  const lastColon = input.lastIndexOf(":");
  if (lastColon !== -1 && input.slice(lastColon + 1).includes(".")) {
    const embedded = input.slice(lastColon + 1);
    if (!net.isIPv4(embedded)) return null;
    const parts = embedded.split(".").map(Number);
    input = `${input.slice(0, lastColon + 1)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string): string[] => (part ? part.split(":") : []);
  const left = parse(halves[0]);
  const right = halves.length === 2 ? parse(halves[1]) : [];
  const groups =
    halves.length === 1
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) {
    return null;
  }
  return groups.map((part) => parseInt(part, 16));
};

const _privateV6 = (address: string): boolean => {
  const groups = _ipv6Groups(address);
  if (!groups) return true;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const v4 = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    return _privateV4(v4);
  }
  if (groups.slice(0, 6).every((group) => group === 0)) {
    const v4 = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    return _privateV4(v4);
  }
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  if ((groups[0] & 0xff00) === 0xff00) return true;
  return false;
};

export const isPrivateAddress = (address: string): boolean => {
  if (net.isIPv4(address)) return _privateV4(address);
  if (!net.isIPv6(address)) return true;
  return _privateV6(address);
};

interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

const _pinAddress = async (url: URL): Promise<PinnedAddress> => {
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new SourceFetchError("Only http and https URLs can be ingested.");
  }
  if (url.username || url.password) {
    throw new SourceFetchError("URLs with credentials are not allowed.");
  }
  const host = _bareHost(url.hostname.toLowerCase());
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new SourceFetchError("Local addresses are not allowed.");
  }

  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new SourceFetchError("Private addresses are not allowed.");
    return { address: host, family: net.isIPv6(host) ? 6 : 4 };
  }

  const records = await lookup(host, { all: true });
  if (records.length === 0 || records.some((record) => isPrivateAddress(record.address))) {
    throw new SourceFetchError("The URL resolves to a private address.");
  }
  const chosen = records[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
};

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const _request = (url: URL, target: PinnedAddress): Promise<RawResponse> =>
  new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(error);
    };

    const lookupPinned = (
      _hostname: string,
      options: { all?: boolean } | undefined,
      callback: (
        error: NodeJS.ErrnoException | null,
        address: string | { address: string; family: number }[],
        family?: number,
      ) => void,
    ) => {
      if (options?.all) callback(null, [{ address: target.address, family: target.family }]);
      else callback(null, target.address, target.family);
    };

    const connectHost = _bareHost(url.hostname);
    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: connectHost,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          host: url.host,
          "user-agent": "Jotty Second Brain/1.0",
          accept: "text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.1",
        },
        servername: url.protocol === "https:" && !net.isIP(connectHost) ? connectHost : undefined,
        family: target.family,
        lookup: lookupPinned as unknown as http.RequestOptions["lookup"],
      },
      (response) => {
        const status = response.statusCode || 0;
        const headers = response.headers;
        if (status >= 300 && status < 400) {
          response.destroy();
          request.destroy();
          if (timer) clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve({ status, headers, body: Buffer.alloc(0) });
          }
          return;
        }
        if (status < 200 || status >= 300) {
          response.destroy();
          fail(new SourceFetchError(`Source returned HTTP ${status}.`));
          request.destroy();
          return;
        }

        const declared = Number(headers["content-length"] || 0);
        if (declared > MAX_BYTES) {
          response.destroy();
          request.destroy();
          fail(new SourceFetchError("Source is larger than 2 MB."));
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        response.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_BYTES) {
            response.destroy();
            request.destroy();
            fail(new SourceFetchError("Source is larger than 2 MB."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          resolve({ status, headers, body: Buffer.concat(chunks) });
        });
        response.on("error", (error) => fail(error));
      },
    );

    request.on("error", (error) => {
      fail(error instanceof SourceFetchError ? error : new SourceFetchError("Could not fetch the source."));
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new SourceFetchError("Source request timed out."));
    });
    timer = setTimeout(() => {
      request.destroy(new SourceFetchError("Source request timed out."));
    }, REQUEST_TIMEOUT_MS);
    request.end();
  });

const _get = async (url: URL, redirects = 0): Promise<RawResponse> => {
  if (redirects > MAX_REDIRECTS) throw new SourceFetchError("Too many redirects.");
  const target = await _pinAddress(url);
  const response = await _request(url, target);
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.location;
    if (!location) throw new SourceFetchError("Redirect without a target.");
    return _get(new URL(location, url), redirects + 1);
  }
  return response;
};

const _decode = (value: string): string =>
  value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]{1,8});/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]{1,10});/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));

const _removeBlock = (html: string, tag: string): string => {
  const lower = html.toLowerCase();
  let output = "";
  let cursor = 0;
  let search = 0;
  while (search < html.length) {
    const open = lower.indexOf(`<${tag}`, search);
    if (open === -1) break;
    const nextChar = lower[open + tag.length + 1];
    if (nextChar && !/[\s>/]/.test(nextChar)) {
      search = open + tag.length + 1;
      continue;
    }
    const openEnd = html.indexOf(">", open);
    if (openEnd === -1) break;
    const close = lower.indexOf(`</${tag}`, openEnd + 1);
    if (close === -1) break;
    const closeEnd = html.indexOf(">", close);
    if (closeEnd === -1) break;
    output += `${html.slice(cursor, open)}\n`;
    cursor = closeEnd + 1;
    search = cursor;
  }
  return `${output}${html.slice(cursor)}`;
};

const _tagText = (html: string, tag: string, limit = Number.POSITIVE_INFINITY): string | null => {
  const lower = html.toLowerCase();
  let open = 0;
  while (open < html.length) {
    open = lower.indexOf(`<${tag}`, open);
    if (open === -1) return null;
    const nextChar = lower[open + tag.length + 1];
    if (!nextChar || /[\s>/]/.test(nextChar)) break;
    open += tag.length + 1;
  }
  const openEnd = html.indexOf(">", open);
  if (openEnd === -1) return null;
  const close = lower.indexOf(`</${tag}`, openEnd + 1);
  if (close === -1) return null;
  return html.slice(openEnd + 1, close).slice(0, limit);
};

const _attrs = (tag: string): Record<string, string> => {
  const attributes: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag))) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[match[1].toLowerCase()] = value;
  }
  return attributes;
};

const _meta = (html: string, key: string): string => {
  const lower = html.toLowerCase();
  let cursor = 0;
  while (cursor < lower.length) {
    const open = lower.indexOf("<meta", cursor);
    if (open === -1) return "";
    const nextChar = lower[open + 5];
    if (nextChar && !/[\s/>]/.test(nextChar)) {
      cursor = open + 5;
      continue;
    }
    const end = html.indexOf(">", open);
    if (end === -1 || end - open > 4096) {
      cursor = open + 5;
      continue;
    }
    const attributes = _attrs(html.slice(open, end + 1));
    if (attributes.property === key || attributes.name === key) {
      return (attributes.content || "").trim();
    }
    cursor = end + 1;
  }
  return "";
};

const _escapeHtml = (value: string): string =>
  value.replace(/</g, "&lt;").replace(/>/g, "&gt;");

const _stripTags = (value: string, replacement = " "): string => {
  let output = "";
  let cursor = 0;
  while (cursor < value.length) {
    const open = value.indexOf("<", cursor);
    if (open === -1) {
      output += value.slice(cursor);
      break;
    }
    output += value.slice(cursor, open);
    const close = value.indexOf(">", open + 1);
    if (close === -1) {
      output += value.slice(open);
      break;
    }
    output += replacement;
    cursor = close + 1;
  }
  return output;
};

const BLOCK_CLOSE_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "tr",
  "blockquote",
]);

const _stripHtml = (html: string): string => {
  let cleaned = html;
  for (const tag of ["script", "style", "noscript", "svg", "template"]) {
    cleaned = _removeBlock(cleaned, tag);
  }
  let text = "";
  let cursor = 0;
  while (cursor < cleaned.length) {
    const open = cleaned.indexOf("<", cursor);
    if (open === -1) {
      text += cleaned.slice(cursor);
      break;
    }
    text += cleaned.slice(cursor, open);
    const close = cleaned.indexOf(">", open + 1);
    if (close === -1) {
      text += cleaned.slice(open);
      break;
    }
    const rawTag = cleaned.slice(open + 1, close).trim();
    const match = rawTag.match(/^(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)/);
    const closing = match?.[1] === "/";
    const name = (match?.[2] || "").toLowerCase();
    if (closing && BLOCK_CLOSE_TAGS.has(name)) text += "\n";
    else if (!closing && name === "br") text += "\n";
    else if (!closing && name === "li") text += "- ";
    else text += " ";
    cursor = close + 1;
  }
  return defangMarkdownImages(_escapeHtml(_decode(text)))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const _decodeStream = (body: Buffer, create: () => Transform): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const stream = create();
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      if (error) {
        stream.destroy();
        reject(error);
      } else {
        resolve(Buffer.concat(chunks));
      }
    };
    stream.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        finish(new SourceFetchError("Source is larger than 2 MB."));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => finish());
    stream.on("error", (error) =>
      finish(
        error instanceof SourceFetchError
          ? error
          : new SourceFetchError("Could not decode the source."),
      ),
    );
    stream.end(body);
  });

const _DECODERS: Record<string, () => Transform> = {
  gzip: createGunzip,
  "x-gzip": createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

const _decodeBody = async (body: Buffer, header: string): Promise<Buffer> => {
  const encodings = header
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry !== "identity")
    .reverse();
  let current = body;
  for (const encoding of encodings) {
    if (current.length > MAX_BYTES) throw new SourceFetchError("Source is larger than 2 MB.");
    const create = _DECODERS[encoding];
    if (!create) throw new SourceFetchError("Source uses an unsupported content encoding.");
    current = await _decodeStream(current, create);
  }
  if (current.length > MAX_BYTES) throw new SourceFetchError("Source is larger than 2 MB.");
  return current;
};

export interface ReadablePage {
  title: string;
  description: string;
  text: string;
}

export const extractReadableText = (rawHtml: string): ReadablePage => {
  const html = rawHtml.slice(0, MAX_HTML_CHARS);
  const titleText = _tagText(html, "title", 8192);
  const h1Text = _tagText(html, "h1", 8192);
  const rawTitle =
    _decode(_meta(html, "og:title")) ||
    _decode(_stripTags(h1Text || titleText || "")) ||
    "Captured source";
  const rawDescription = _decode(_meta(html, "og:description") || _meta(html, "description"));
  const safeText = (value: string): string =>
    _escapeHtml(defangMarkdownImages(value)).replace(/\s+/g, " ").trim();

  const main =
    _tagText(html, "article") || _tagText(html, "main") || _tagText(html, "body") || html;

  return {
    title: safeText(rawTitle).slice(0, 180) || "Captured source",
    description: safeText(rawDescription).slice(0, 500),
    text: _stripHtml(main).slice(0, 60000),
  };
};

export const hashText = (text: string): string =>
  createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex").slice(0, 64);

export const fetchReadableSource = async (
  rawUrl: string,
): Promise<ReadablePage & { url: string }> => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SourceFetchError("Enter a valid URL.");
  }
  const response = await _get(url);
  const decoded = await _decodeBody(
    response.body,
    String(response.headers["content-encoding"] || ""),
  );
  const body = decoded.toString("utf8");
  const contentType = String(response.headers["content-type"] || "");
  const page =
    contentType.includes("html") || /<html|<body|<article/i.test(body)
      ? extractReadableText(body)
      : {
          title: _bareHost(url.hostname),
          description: "",
          text: defangMarkdownImages(_escapeHtml(body.trim().slice(0, 60000))),
        };
  if (!page.text.trim()) throw new SourceFetchError("No readable text found at that URL.");
  return { ...page, url: url.toString() };
};
