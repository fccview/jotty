import { URL_TAIL } from "@/app/_utils/markdown/serialize/autolinks";

export const BARE_URL_SOURCE = String.raw`https?:\/\/(?:(?!\[\[|\[[^\[\]]*\]\()[^\s<>])+`;
const TRAILING = new RegExp(`[${URL_TAIL}]+$`);
const OUTSIDE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const URL_BOUNDARY = /[\s(*_~]/;

export const outsideHref = (href: string): string | null => {
  try {
    return OUTSIDE_PROTOCOLS.has(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
};

export const startsUrl = (text: string, at: number): boolean =>
  at === 0 || URL_BOUNDARY.test(text[at - 1]);

const _strayBracket = (url: string): number => {
  let open = 0;
  for (let at = 0; at < url.length; at++) {
    if (url[at] === "(") open++;
    if (url[at] === ")" && --open < 0) return at;
  }
  return url.length;
};

export const trimUrl = (url: string): string =>
  url.slice(0, _strayBracket(url)).replace(TRAILING, "");
