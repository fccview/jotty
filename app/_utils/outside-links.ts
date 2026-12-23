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

const _count = (text: string, char: string): number => text.split(char).length - 1;

export const trimUrl = (found: string, before?: string): string => {
  let end = _strayBracket(found);
  const kept = found.slice(0, end);
  let extra = _count(kept, "]") - _count(kept, "[");

  while (end > 0) {
    const last = kept[end - 1];
    if (last === "]" && extra > 0) extra--;
    else if (EMPHASIS.includes(last) ? last !== before : !PUNCTUATION.includes(last)) break;
    end--;
  }
  return kept.slice(0, end);
};
