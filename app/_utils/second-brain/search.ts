import type { SecondBrainNote, SecondBrainSearchHit } from "@/app/_types/second-brain";
import { noteTypeOf, stripMarkdown } from "./format";

const _snippet = (content: string, query: string): string => {
  const plain = stripMarkdown(content);
  if (!plain) return "";
  const at = plain.toLowerCase().indexOf(query.toLowerCase());
  if (at === -1) return plain.length > 180 ? `${plain.slice(0, 179)}...` : plain;
  const start = Math.max(0, at - 70);
  const end = Math.min(plain.length, at + query.length + 110);
  return `${start > 0 ? "..." : ""}${plain.slice(start, end).trim()}${end < plain.length ? "..." : ""}`;
};

export const searchSecondBrainNotes = (
  notes: SecondBrainNote[],
  query: string,
  limit = 20,
): SecondBrainSearchHit[] => {
  const needle = query.trim();
  if (needle.length < 2) return [];

  const terms = needle.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = notes
    .filter((note) => !note.encrypted)
    .map((note) => {
      const title = note.title.toLowerCase();
      const tags = note.tags.join(" ").toLowerCase();
      const body = `${note.content || ""}`.toLowerCase();
      const haystack = `${title} ${tags} ${body}`;
      if (!terms.every((term) => haystack.includes(term))) return null;

      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += 8;
        if (tags.includes(term)) score += 3;
        const first = body.indexOf(term);
        if (first !== -1) score += 2;
        score += Math.min(4, body.split(term).length - 1) * 0.25;
      }
      if (body.includes(needle.toLowerCase())) score += 3;
      return { note, score };
    })
    .filter((entry): entry is { note: SecondBrainNote; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score || b.note.updatedAt.localeCompare(a.note.updatedAt))
    .slice(0, limit);

  return scored.map(({ note }) => ({
    uuid: note.uuid,
    title: note.title,
    category: note.category,
    type: noteTypeOf(note.extraMetadata) || "note",
    excerpt: _snippet(note.content, needle),
    updatedAt: note.updatedAt,
  }));
};
