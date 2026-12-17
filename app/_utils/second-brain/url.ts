import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import net from "node:net";

export class SourceFetchError extends Error {}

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

export const isPrivateAddress = (address: string): boolean => {
  if (net.isIPv4(address)) return PRIVATE_V4.some((pattern) => pattern.test(address));
  if (!net.isIPv6(address)) return true;
  const lower = address.toLowerCase();
  if (lower === "::1" || lower === "::" || lower === "0:0:0:0:0:0:0:1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80")) return true;
  return lower.includes("::ffff:127.") || lower.includes("::ffff:10.") || lower.includes("::ffff:192.168.");
};

const _assertHost = async (url: URL): Promise<void> => {
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new SourceFetchError("Only http and https URLs can be ingested.");
  }
  if (url.username || url.password) {
    throw new SourceFetchError("URLs with credentials are not allowed.");
  }
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new SourceFetchError("Local addresses are not allowed.");
  }
  if (net.isIP(host) && isPrivateAddress(host)) {
    throw new SourceFetchError("Private addresses are not allowed.");
  }

  const records = await lookup(host, { all: true });
  if (records.length === 0 || records.some((record) => isPrivateAddress(record.address))) {
    throw new SourceFetchError("The URL resolves to a private address.");
  }
};

const _decode = (value: string): string =>
  value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));

const _stripHtml = (html: string): string =>
  _decode(
    html
      .replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, "\n")
      .replace(/<\/(p|div|section|article|main|li|h[1-6]|tr|blockquote)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const _meta = (html: string, key: string): string => {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
    "i",
  );
  const match = html.match(pattern);
  return _decode((match?.[1] || match?.[2] || "").trim());
};

export interface ReadablePage {
  title: string;
  description: string;
  text: string;
}

export const extractReadableText = (html: string): ReadablePage => {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title =
    _meta(html, "og:title") ||
    _decode((h1Match?.[1] || titleMatch?.[1] || "").replace(/<[^>]+>/g, " ")).trim() ||
    "Captured source";
  const description = _meta(html, "og:description") || _meta(html, "description");

  const main =
    html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
    html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
    html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ||
    html;

  return {
    title: title.slice(0, 180),
    description: description.slice(0, 500),
    text: _stripHtml(main).slice(0, 60000),
  };
};

export const hashText = (text: string): string =>
  createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex").slice(0, 64);

const MAX_BYTES = 2 * 1024 * 1024;

const _get = async (url: URL, redirects = 0): Promise<Response> => {
  if (redirects > 3) throw new SourceFetchError("Too many redirects.");
  await _assertHost(url);
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: {
      "user-agent": "Jotty Second Brain/1.0",
      accept: "text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.1",
    },
  });
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) throw new SourceFetchError("Redirect without a target.");
    return _get(new URL(location, url), redirects + 1);
  }
  if (!response.ok) throw new SourceFetchError(`Source returned HTTP ${response.status}.`);
  return response;
};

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
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) throw new SourceFetchError("Source is larger than 2 MB.");

  const body = await response.text();
  if (body.length > MAX_BYTES) throw new SourceFetchError("Source is larger than 2 MB.");
  const contentType = response.headers.get("content-type") || "";
  const page = contentType.includes("html") || /<html|<body|<article/i.test(body)
    ? extractReadableText(body)
    : {
        title: url.hostname,
        description: "",
        text: body.trim().slice(0, 60000),
      };
  if (!page.text.trim()) throw new SourceFetchError("No readable text found at that URL.");
  return { ...page, url: url.toString() };
};
