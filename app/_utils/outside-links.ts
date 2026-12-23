export const URL_START_SOURCE = String.raw`https?:\/\/(?=[^\s<>])`;
const URL_BREAK = /[\s<>]/;
const NEXT_LINK = new RegExp(String.raw`\[\[|\[[^\[\]]*\]\(`, "y");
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

const _count = (text: string, char: string): number => text.split(char).length - 1;

const _stop = (text: string, start: number): number => {
  let open = 0;
  for (let at = start; at < text.length; at++) {
    const char = text[at];
    if (URL_BREAK.test(char)) return at;
    if (char === "(") open++;
    if (char === ")" && --open < 0) return at;
    if (char !== "[") continue;
    NEXT_LINK.lastIndex = at;
    if (NEXT_LINK.test(text)) return at;
  }
  return text.length;
};

export const urlEnd = (text: string, start: number): number => {
  const before = text[start - 1];
  let end = _stop(text, start);
  const url = text.slice(start, end);
  let extra = _count(url, "]") - _count(url, "[");

  while (end > start) {
    const last = text[end - 1];
    if (last === "]" && extra > 0) extra--;
    else if (EMPHASIS.includes(last) ? last !== before : !PUNCTUATION.includes(last)) break;
    end--;
  }
  return end;
};
