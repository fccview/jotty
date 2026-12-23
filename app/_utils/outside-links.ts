export const BARE_URL_SOURCE = String.raw`https?:\/\/(?:(?!\[\[|\[[^\[\]]*\]\()[^\s<>])+`;
const PUNCTUATION = ".,:;\"'!?";
const EMPHASIS = "*_~";
const OUTSIDE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const URL_BOUNDARY = /[\s([*_~]/;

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

const _isTail = (url: string, before?: string): boolean => {
  const end = url[url.length - 1];
  if (EMPHASIS.includes(end)) return end === before;
  if (end === "]") return url.split("]").length > url.split("[").length;
  return PUNCTUATION.includes(end);
};

export const trimUrl = (found: string, before?: string): string => {
  let url = found.slice(0, _strayBracket(found));
  while (url && _isTail(url, before)) url = url.slice(0, -1);
  return url;
};
