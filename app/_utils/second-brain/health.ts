import {
  SECOND_BRAIN_CONTENT_TYPES,
  SECOND_BRAIN_ORPHAN_EXEMPT,
  SECOND_BRAIN_PREAMBLE_EXEMPT,
  SECOND_BRAIN_TEMPLATE_LEFTOVER,
  secondBrainInRoot,
} from "@/app/_consts/second-brain";
import type {
  SecondBrainHealthFinding,
  SecondBrainHealthReport,
  SecondBrainNote,
} from "@/app/_types/second-brain";
import { SecondBrainNoteTypes } from "@/app/_types/second-brain";
import { hasPreamble, normalizeTitle, noteTypeOf } from "./format";

const ATTACHMENT_EXTENSION =
  /\.(png|jpe?g|gif|svg|webp|avif|pdf|zip|mp3|mp4|mov|wav|md)$/i;

const _wikis = (content: string): string[] => {
  const withoutCode = content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`]*`/g, "");
  return Array.from(withoutCode.matchAll(/\[\[([^\]]+)\]\]/g))
    .map((match) => match[1].split("|")[0].split("#")[0].trim())
    .filter(Boolean);
};

const _aliases = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") return [value];
  return [];
};

const _pathKey = (category: string, title: string): string =>
  normalizeTitle(`${category}/${title}`);

const _withoutRoot = (category: string, title: string): string | null => {
  const parts = category.split("/");
  if (parts.length < 2) return null;
  return normalizeTitle(`${parts.slice(1).join("/")}/${title}`);
};

const _noteKeys = (note: SecondBrainNote): string[] => {
  const keys = [
    normalizeTitle(note.title),
    _pathKey(note.category, note.title),
    _withoutRoot(note.category, note.title),
    ..._aliases(note.extraMetadata?.aliases).map(normalizeTitle),
  ];
  return keys.filter((key): key is string => Boolean(key));
};

const _linkTarget = (raw: string): string =>
  normalizeTitle(
    raw
      .split("|")[0]
      .split("#")[0]
      .trim()
      .replace(/^\/+/, "")
      .replace(/\.md$/i, ""),
  );

const _isExternal = (target: string): boolean =>
  /^(https?:|mailto:|tel:|data:)/i.test(target) || target.length === 0;

const _buildIndex = (notes: SecondBrainNote[]): Map<string, string> => {
  const index = new Map<string, string>();
  for (const note of notes) {
    for (const key of _noteKeys(note)) {
      if (!index.has(key)) index.set(key, note.uuid);
    }
  }
  return index;
};

const _resolve = (target: string, index: Map<string, string>): string | null => {
  const direct = index.get(target);
  if (direct) return direct;
  const leaf = target.split("/").pop();
  return leaf ? index.get(leaf) || null : null;
};

const _validTag = (tag: string): boolean =>
  !/[\s.]/.test(tag) && !/^\d+$/.test(tag) && !tag.startsWith("#");

export const analyzeSecondBrainHealth = (
  notes: SecondBrainNote[],
  options: { scope?: "second-brain" | "all" } = {},
): SecondBrainHealthReport => {
  const scoped = (options.scope === "all" ? notes : notes.filter((note) => secondBrainInRoot(note.category))).filter(
    (note) => !note.encrypted,
  );
  const findings: SecondBrainHealthFinding[] = [];
  const index = _buildIndex(notes.filter((note) => !note.encrypted));
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();

  for (const note of scoped) {
    const metadata = note.extraMetadata || {};
    const type = noteTypeOf(metadata);
    const inRoot = secondBrainInRoot(note.category);
    const target = inRoot || Boolean(type) || metadata["ai-first"] === true;

    if (target) {
      const missing: string[] = [];
      if (!metadata.date && !metadata.createdAt) missing.push("date");
      if (!type) missing.push("type");
      if (!note.tags.length) missing.push("tags");
      if (metadata["ai-first"] !== true) missing.push("ai-first");
      if (missing.length > 0) {
        findings.push({
          code: "missing-fields",
          severity: "warning",
          noteUuid: note.uuid,
          noteTitle: note.title,
          category: note.category,
          messageKey: "health.findings.missingFields",
          messageValues: { fields: missing.join(", ") },
        });
      }

      if (!SECOND_BRAIN_PREAMBLE_EXEMPT.has(type) && !hasPreamble(note.content || "")) {
        findings.push({
          code: "missing-preamble",
          severity: "warning",
          noteUuid: note.uuid,
          noteTitle: note.title,
          category: note.category,
          messageKey: "health.findings.missingPreamble",
        });
      }
    }

    const trimmed = (note.content || "").trimStart();
    if (/^```(?:markdown|md)?\s*\n---\s*\n/.test(trimmed)) {
      findings.push({
        code: "code-fence-wrapped",
        severity: "error",
        noteUuid: note.uuid,
        noteTitle: note.title,
        category: note.category,
        messageKey: "health.findings.codeFenceWrapped",
      });
    }

    if (SECOND_BRAIN_TEMPLATE_LEFTOVER.test(note.content || "")) {
      findings.push({
        code: "template-leftover",
        severity: "warning",
        noteUuid: note.uuid,
        noteTitle: note.title,
        category: note.category,
        messageKey: "health.findings.templateLeftover",
      });
    }

    const badTags = note.tags.filter((tag) => !_validTag(tag));
    if (badTags.length > 0) {
      findings.push({
        code: "invalid-tag",
        severity: "warning",
        noteUuid: note.uuid,
        noteTitle: note.title,
        category: note.category,
        messageKey: "health.findings.invalidTag",
        messageValues: { tags: badTags.join(", ") },
      });
    }

    const seenTargets = new Set<string>();
    for (const raw of _wikis(note.content || "")) {
      const targetKey = _linkTarget(raw);
      if (_isExternal(targetKey)) continue;
      if (seenTargets.has(targetKey)) continue;
      seenTargets.add(targetKey);

      const resolved = _resolve(targetKey, index);
      if (resolved) {
        if (resolved !== note.uuid) {
          const out = outgoing.get(note.uuid) || new Set<string>();
          out.add(resolved);
          outgoing.set(note.uuid, out);
          const inc = incoming.get(resolved) || new Set<string>();
          inc.add(note.uuid);
          incoming.set(resolved, inc);
        }
        continue;
      }

      const attachment = ATTACHMENT_EXTENSION.test(targetKey);
      findings.push({
        code: attachment ? "missing-attachment" : "wanted-note",
        severity: attachment ? "warning" : "info",
        noteUuid: note.uuid,
        noteTitle: note.title,
        category: note.category,
        target: raw,
        messageKey: attachment
          ? "health.findings.missingAttachment"
          : "health.findings.wantedNote",
        messageValues: { target: raw },
      });
    }

    if (inRoot && (type === SecondBrainNoteTypes.PROJECT || type === SecondBrainNoteTypes.PERSON)) {
      const age = Date.now() - new Date(note.updatedAt).getTime();
      if (Number.isFinite(age) && age > 90 * 24 * 60 * 60 * 1000) {
        findings.push({
          code: "stale",
          severity: "info",
          noteUuid: note.uuid,
          noteTitle: note.title,
          category: note.category,
          messageKey: "health.findings.stale",
          messageValues: { type },
        });
      }
    }
  }

  for (const note of scoped) {
    const type = noteTypeOf(note.extraMetadata);
    if (
      secondBrainInRoot(note.category) &&
      SECOND_BRAIN_CONTENT_TYPES.has(type) &&
      !SECOND_BRAIN_ORPHAN_EXEMPT.has(type) &&
      !(outgoing.get(note.uuid)?.size) &&
      !(incoming.get(note.uuid)?.size)
    ) {
      findings.push({
        code: "orphan",
        severity: "info",
        noteUuid: note.uuid,
        noteTitle: note.title,
        category: note.category,
        messageKey: "health.findings.orphan",
      });
    }
  }

  const byTitle = new Map<string, SecondBrainNote[]>();
  for (const note of scoped) {
    const type = noteTypeOf(note.extraMetadata);
    if (
      type === SecondBrainNoteTypes.DAILY ||
      type === SecondBrainNoteTypes.LOG ||
      type === SecondBrainNoteTypes.REVIEW ||
      type === SecondBrainNoteTypes.CONFIG ||
      type === SecondBrainNoteTypes.INDEX
    ) {
      continue;
    }
    const key = normalizeTitle(note.title);
    if (!key) continue;
    const group = byTitle.get(key) || [];
    group.push(note);
    byTitle.set(key, group);
  }
  for (const group of Array.from(byTitle.values())) {
    if (group.length < 2) continue;
    findings.push({
      code: "duplicate-title",
      severity: "warning",
      noteTitle: group[0].title,
      messageKey: "health.findings.duplicateTitle",
      messageValues: { count: group.length },
      target: group.map((note) => note.uuid).join(","),
    });
  }

  const rank = { error: 0, warning: 1, info: 2 } as const;
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || a.code.localeCompare(b.code));

  const summary = {
    scanned: scoped.length,
    errors: findings.filter((finding) => finding.severity === "error").length,
    warnings: findings.filter((finding) => finding.severity === "warning").length,
    info: findings.filter((finding) => finding.severity === "info").length,
    total: findings.length,
  };

  return { summary, findings };
};
