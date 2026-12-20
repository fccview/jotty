import { Modes } from "@/app/_types/enums";
import type { Note, SanitisedUser } from "@/app/_types";
import type {
  SecondBrainAskResult,
  SecondBrainCaptureInput,
  SecondBrainCaptureResult,
  SecondBrainCategoryType,
  SecondBrainExport,
  SecondBrainHealthReport,
  SecondBrainHealthScope,
  SecondBrainInsightResult,
  SecondBrainNote,
  SecondBrainNoteSummary,
  SecondBrainOperationWarning,
  SecondBrainOverview,
  SecondBrainSearchHit,
  SecondBrainSourceInput,
} from "@/app/_types/second-brain";
import { SecondBrainNoteTypes } from "@/app/_types/second-brain";
import {
  SECOND_BRAIN_CAPTURE_TYPES,
  SECOND_BRAIN_FOLDER_NAMES,
  SECOND_BRAIN_INDEX_TITLE,
  SECOND_BRAIN_OPERATING_MANUAL_TITLE,
  SECOND_BRAIN_ROOT,
  secondBrainFolder,
} from "@/app/_consts/second-brain";
import { createCategory, getCategories } from "@/app/_server/actions/category";
import { makeNote } from "@/app/_server/actions/note/creator";
import { getNoteById, getUserNotes } from "@/app/_server/actions/note/queries";
import { spliceNote, SPLICE_UNCHANGED } from "@/app/_server/actions/note/splice";
import { runQueued } from "@/app/_server/actions/lib/concurrency";
import { extractYamlMetadata, splitFrontmatter } from "@/app/_utils/yaml-metadata-utils";
import { analyzeSecondBrainHealth } from "@/app/_utils/second-brain/health";
import {
  appendToSection,
  buildCaptureNote,
  buildChallengeNote,
  buildDailyNote,
  buildIndexNote,
  buildLogNote,
  buildOperatingManual,
  buildReconciliationNote,
  buildReviewNote,
  buildSourceNote,
  buildSynthesisNote,
  cleanTitle,
  excerptOf,
  findSectionRange,
  formatLogEntry,
  localDate,
  localTime,
  normalizeTitle,
  noteLink,
  noteTypeOf,
  parseTagInput,
  type IndexEntry,
} from "@/app/_utils/second-brain/format";
import {
  askMessages,
  challengeMessages,
  chatCompletion,
  cleanModelOutput,
  isAiConfigured,
  reconciliationMessages,
  selectSecondBrainContext,
  synthesisMessages,
} from "@/app/_utils/second-brain/ai";
import { searchSecondBrainNotes } from "@/app/_utils/second-brain/search";
import { fetchReadableSource, hashText } from "@/app/_utils/second-brain/url";

const _queueKey = (actor: SanitisedUser) => `second-brain:${actor.username}`;

const _snapshot = (note: Note): SecondBrainNote => ({
  id: note.id,
  uuid: note.uuid,
  title: note.title,
  category: note.category || "Uncategorized",
  content: note.content || "",
  tags: note.tags || [],
  extraMetadata: note.extraMetadata,
  createdAt: note.createdAt,
  updatedAt: note.updatedAt,
  encrypted: note.encrypted,
});

const _summary = (note: Note): SecondBrainNoteSummary => ({
  uuid: note.uuid,
  title: note.title,
  category: note.category || "Uncategorized",
  type: noteTypeOf(note.extraMetadata) || "note",
  tags: note.tags || [],
  updatedAt: note.updatedAt,
});

const _hit = (note: SecondBrainNote): SecondBrainSearchHit => ({
  uuid: note.uuid,
  title: note.title,
  category: note.category,
  type: noteTypeOf(note.extraMetadata) || "note",
  excerpt: excerptOf(note.content, 160),
  updatedAt: note.updatedAt,
});

const _noteList = async (
  result: Awaited<ReturnType<typeof getUserNotes>>,
): Promise<Note[]> => {
  if (!result.success) throw new Error(result.error || "Failed to read notes");
  return (result.data as Note[]) || [];
};

const _rootNotes = async (actor: SanitisedUser): Promise<Note[]> =>
  _noteList(
    await getUserNotes({
      username: actor.username,
      filter: { type: "category", value: SECOND_BRAIN_ROOT },
    }),
  );

const _allNotes = async (actor: SanitisedUser): Promise<Note[]> =>
  _noteList(await getUserNotes({ username: actor.username }));

const _notesIn = async (actor: SanitisedUser, folder: string): Promise<Note[]> =>
  _noteList(
    await getUserNotes({
      username: actor.username,
      filter: { type: "category", value: folder },
    }),
  );

const _find = (notes: Note[], title: string, category?: string): Note | undefined =>
  notes.find(
    (note) =>
      normalizeTitle(note.title) === normalizeTitle(title) &&
      (!category || note.category === category),
  );

const _isGeneratedType = (note: Note, type: SecondBrainNoteTypes): boolean =>
  noteTypeOf(note.extraMetadata) === type &&
  note.extraMetadata?.["auto-generated"] === true;

const _generatedTarget = (
  notes: Note[],
  folder: string,
  title: string,
  type: SecondBrainNoteTypes,
): { existing: Note | null; title: string } => {
  const exact = notes.find(
    (note) => note.category === folder && normalizeTitle(note.title) === normalizeTitle(title),
  );
  if (exact && _isGeneratedType(exact, type)) {
    return { existing: exact, title: exact.title };
  }
  if (!exact) return { existing: null, title };

  let suffix = 1;
  while (true) {
    const candidate = suffix === 1 ? `${title} (generated)` : `${title} (generated ${suffix})`;
    const match = notes.find(
      (note) =>
        note.category === folder &&
        normalizeTitle(note.title) === normalizeTitle(candidate),
    );
    if (!match) return { existing: null, title: candidate };
    if (_isGeneratedType(match, type)) return { existing: match, title: match.title };
    suffix += 1;
  }
};

const _make = async (
  actor: SanitisedUser,
  title: string,
  category: string,
  content: string,
): Promise<Note> => {
  const formData = new FormData();
  formData.append("title", title);
  formData.append("category", category);
  formData.append("rawContent", content);
  const result = await makeNote(actor, formData);
  if (!result.success || !result.data) throw new Error(result.error || "Failed to create note");
  return result.data;
};

const _edit = async (
  actor: SanitisedUser,
  note: Note,
  content: string,
  expectedType: SecondBrainNoteTypes,
): Promise<Note> => {
  const { body } = splitFrontmatter(content);
  const { metadata } = extractYamlMetadata(content);
  const result = await spliceNote(actor, note.uuid, (_body, stored) => {
    if (
      noteTypeOf(stored) !== expectedType ||
      stored["auto-generated"] !== true
    ) {
      return { error: "Refusing to replace a note that is not a generated artifact" };
    }
    return { body, metadata };
  });
  if (!result.success && result.error !== SPLICE_UNCHANGED) {
    throw new Error(result.error || "Failed to update note");
  }
  return (await getNoteById(note.uuid, actor.username)) || note;
};

const _ensurePaths = async (paths: string[]): Promise<void> => {
  const result = await getCategories(Modes.NOTES);
  const known = new Set((result.success && result.data ? result.data : []).map((category) => category.path));
  for (const categoryPath of paths) {
    const parts = categoryPath.split("/");
    for (let index = 0; index < parts.length; index += 1) {
      const path = parts.slice(0, index + 1).join("/");
      if (known.has(path)) continue;
      const data = new FormData();
      data.append("name", parts[index]);
      if (index > 0) data.append("parent", parts.slice(0, index).join("/"));
      data.append("mode", Modes.NOTES);
      const created = await createCategory(data);
      if ("error" in created && created.error) throw new Error(created.error);
      known.add(path);
    }
  }
};

const _ensureCategory = async (categoryPath: string): Promise<void> =>
  _ensurePaths([categoryPath]);

const _ensureCategories = async (): Promise<void> =>
  _ensurePaths([
    SECOND_BRAIN_ROOT,
    ...SECOND_BRAIN_FOLDER_NAMES.map((name) => `${SECOND_BRAIN_ROOT}/${name}`),
  ]);

const _ensureDaily = async (actor: SanitisedUser): Promise<Note> => {
  const date = localDate();
  const folder = secondBrainFolder(SecondBrainNoteTypes.DAILY);
  await _ensureCategory(folder);
  const existing = _find(await _notesIn(actor, folder), date, folder);
  if (existing) return existing;
  return _make(actor, date, folder, buildDailyNote(date));
};

const _ensureLog = async (actor: SanitisedUser): Promise<Note> => {
  const date = localDate();
  const folder = secondBrainFolder(SecondBrainNoteTypes.LOG);
  await _ensureCategory(folder);
  const existing = _find(await _notesIn(actor, folder), date, folder);
  if (existing) return existing;
  return _make(actor, date, folder, buildLogNote(date));
};

const _collectWarnings = (
  ...warnings: Array<SecondBrainOperationWarning | null | undefined>
): SecondBrainOperationWarning[] =>
  Array.from(
    new Set(warnings.filter((warning): warning is SecondBrainOperationWarning => Boolean(warning))),
  );

const _withWarnings = <T extends object>(
  value: T,
  warnings: Array<SecondBrainOperationWarning | null | undefined>,
): T & { warnings?: SecondBrainOperationWarning[] } => {
  const collected = _collectWarnings(...warnings);
  return collected.length > 0 ? { ...value, warnings: collected } : value;
};

const _appendLog = async (
  actor: SanitisedUser,
  action: string,
  detail: string,
): Promise<SecondBrainOperationWarning | null> => {
  const line = formatLogEntry(action, detail, localTime());
  try {
    const note = await _ensureLog(actor);
    const result = await spliceNote(actor, note.uuid, (body) => ({
      body: appendToSection(body, "Log", line),
    }));
    if (result.success || result.error === SPLICE_UNCHANGED) return null;
    console.warn("Second Brain log append failed; falling back to the Daily note:", result.error);
  } catch (error) {
    console.warn("Second Brain log append failed; falling back to the Daily note:", error);
  }
  await _appendDaily(actor, "Log", `- ${line}`, line);
  return "log-not-updated";
};

interface DailyAppendResult {
  note: Note | null;
  warning: SecondBrainOperationWarning | null;
}

const _sectionContains = (
  content: string,
  section: string,
  marker: string,
): boolean => {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const range = findSectionRange(lines, section);
  if (!range) return false;
  return lines.slice(range.start + 1, range.end).some((line) => line.includes(marker));
};

const _appendDaily = async (
  actor: SanitisedUser,
  section: string,
  line: string,
  marker: string,
): Promise<DailyAppendResult> => {
  let daily: Note | null = null;
  try {
    daily = await _ensureDaily(actor);
    const current = await getNoteById(daily.uuid, actor.username);
    if (current && _sectionContains(current.content, section, marker)) {
      return { note: daily, warning: null };
    }
    const result = await spliceNote(actor, daily.uuid, (body) => ({
      body: appendToSection(body, section, line),
    }));
    if (!result.success && result.error !== SPLICE_UNCHANGED) {
      console.warn("Second Brain daily update failed:", result.error);
      return { note: daily, warning: "daily-not-updated" };
    }
    return { note: daily, warning: null };
  } catch (error) {
    console.warn("Second Brain daily update failed:", error);
    return { note: daily, warning: "daily-not-updated" };
  }
};

const _appendDailyCapture = async (
  actor: SanitisedUser,
  note: Note,
  noteType: string,
): Promise<DailyAppendResult> =>
  _appendDaily(
    actor,
    "Captures",
    `- ${localTime()} ${noteLink(note)} (${noteType})`,
    note.uuid,
  );

const _appendDailyReview = async (
  actor: SanitisedUser,
  note: Note,
): Promise<DailyAppendResult> =>
  _appendDaily(actor, "Reviews", `- ${localTime()} ${noteLink(note)}`, note.uuid);

const _appendDailyThinking = async (
  actor: SanitisedUser,
  note: Note,
  type: string,
): Promise<DailyAppendResult> =>
  _appendDaily(actor, "Thinking", `- ${localTime()} ${noteLink(note)} (${type})`, note.uuid);

const _overviewOf = (
  notes: Note[],
  warnings: SecondBrainOperationWarning[] = [],
): SecondBrainOverview => {
  const counts: Record<string, number> = {};
  for (const note of notes) {
    const type = noteTypeOf(note.extraMetadata) || "note";
    counts[type] = (counts[type] || 0) + 1;
  }
  const today = localDate();
  const daily = notes.find(
    (note) =>
      note.category === secondBrainFolder(SecondBrainNoteTypes.DAILY) &&
      note.title === today,
  );
  const indexFolder = secondBrainFolder(SecondBrainNoteTypes.INDEX);
  const index =
    notes.find(
      (note) =>
        note.category === indexFolder &&
        _isGeneratedType(note, SecondBrainNoteTypes.INDEX),
    ) ??
    notes.find(
      (note) =>
        note.category === indexFolder &&
        normalizeTitle(note.title) === normalizeTitle(SECOND_BRAIN_INDEX_TITLE),
    );
  const manual = notes.find(
    (note) =>
      note.category === secondBrainFolder(SecondBrainNoteTypes.CONFIG) &&
      normalizeTitle(note.title) === normalizeTitle(SECOND_BRAIN_OPERATING_MANUAL_TITLE),
  );
  const recent = [...notes]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map(_summary);

  return _withWarnings(
    {
      initialized: Boolean(manual && index),
      aiConfigured: isAiConfigured(),
      total: notes.length,
      countsByType: counts,
      recent,
      daily: daily ? { uuid: daily.uuid, title: daily.title } : null,
      index: index ? { uuid: index.uuid, title: index.title } : null,
      operatingManual: manual ? { uuid: manual.uuid, title: manual.title } : null,
    },
    warnings,
  );
};

export const overview = async (actor: SanitisedUser): Promise<SecondBrainOverview> =>
  _overviewOf(await _rootNotes(actor));

const _generateIndex = async (actor: SanitisedUser): Promise<Note> => {
  const notes = await _rootNotes(actor);
  const entries: IndexEntry[] = notes
    .filter((note) => !note.owner || note.owner === actor.username)
    .filter((note) => {
      const type = noteTypeOf(note.extraMetadata);
      return (
        type !== SecondBrainNoteTypes.CONFIG &&
        type !== SecondBrainNoteTypes.INDEX &&
        type !== SecondBrainNoteTypes.LOG
      );
    })
    .map((note) => ({
      uuid: note.uuid,
      title: note.title,
      type: noteTypeOf(note.extraMetadata) || "note",
      category: note.category || SECOND_BRAIN_ROOT,
      description: excerptOf(note.content || "", 120),
    }));
  const date = localDate();
  const content = buildIndexNote(entries, date);
  const folder = secondBrainFolder(SecondBrainNoteTypes.INDEX);
  await _ensureCategory(folder);
  const target = _generatedTarget(
    notes,
    folder,
    SECOND_BRAIN_INDEX_TITLE,
    SecondBrainNoteTypes.INDEX,
  );
  if (target.existing) {
    return _edit(actor, target.existing, content, SecondBrainNoteTypes.INDEX);
  }
  return _make(actor, target.title, folder, content);
};

export const initialize = async (actor: SanitisedUser): Promise<SecondBrainOverview> =>
  runQueued(_queueKey(actor), async () => {
    await _ensureCategories();
    const notes = await _rootNotes(actor);
    const metaFolder = secondBrainFolder(SecondBrainNoteTypes.CONFIG);
    if (!_find(notes, SECOND_BRAIN_OPERATING_MANUAL_TITLE, metaFolder)) {
      await _make(
        actor,
        SECOND_BRAIN_OPERATING_MANUAL_TITLE,
        metaFolder,
        buildOperatingManual(localDate()),
      );
    }
    await _ensureDaily(actor);
    await _generateIndex(actor);
    const warning = await _appendLog(actor, "init", "Second Brain workspace initialized");
    return _overviewOf(await _rootNotes(actor), _collectWarnings(warning));
  });

export const capture = async (
  actor: SanitisedUser,
  input: SecondBrainCaptureInput,
): Promise<SecondBrainCaptureResult> =>
  runQueued(_queueKey(actor), async () => {
    const type = input.type;
    if (!SECOND_BRAIN_CAPTURE_TYPES.includes(type)) throw new Error("Unsupported note type");
    const title = cleanTitle(input.title || "");
    const body = (input.body || "").trim();
    if (!title) throw new Error("A title is required");
    if (!body) throw new Error("Some content is required");

    const folder = secondBrainFolder(type);
    const date = localDate();
    await _ensureCategory(folder);
    const notes = await _notesIn(actor, folder);
    const existing = _find(notes, title, folder);
    let note: Note;

    if (existing) {
      const current = (await getNoteById(existing.uuid, actor.username)) || existing;
      if (!(current.content || "").includes(body)) {
        const result = await spliceNote(actor, existing.uuid, (bodyText) => ({
          body: `${bodyText.trimEnd()}\n\n## Update ${date}\n${body}\n`,
        }));
        if (!result.success && result.error !== SPLICE_UNCHANGED) {
          throw new Error(result.error || "Failed to update the existing note");
        }
      }
      note = (await getNoteById(existing.uuid, actor.username)) || existing;
    } else {
      note = await _make(
        actor,
        title,
        folder,
        buildCaptureNote({
          type,
          title,
          body,
          date,
          tags: parseTagInput(input.tags),
        }),
      );
    }

    const daily = await _appendDailyCapture(actor, note, type);
    const warning = await _appendLog(actor, "capture", `${noteLink(note)} (${type})`);
    return _withWarnings(
      {
        note: _summary(note),
        daily: daily.note ? { uuid: daily.note.uuid, title: daily.note.title } : null,
      },
      [daily.warning, warning],
    );
  });

export const openDaily = async (actor: SanitisedUser): Promise<Note> =>
  runQueued(_queueKey(actor), async () => _ensureDaily(actor));

export const find = async (
  actor: SanitisedUser,
  query: string,
): Promise<SecondBrainSearchHit[]> => {
  const notes = (await _rootNotes(actor)).map(_snapshot);
  return searchSecondBrainNotes(notes, query);
};

export const byType = async (
  actor: SanitisedUser,
  type: SecondBrainCategoryType,
): Promise<SecondBrainNoteSummary[]> => {
  const notes = await _rootNotes(actor);
  return notes
    .filter((note) => noteTypeOf(note.extraMetadata) === type)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(_summary);
};

export const health = async (
  actor: SanitisedUser,
  scope: SecondBrainHealthScope = "second-brain",
): Promise<SecondBrainHealthReport> => {
  const notes = scope === "all" ? await _allNotes(actor) : await _rootNotes(actor);
  return analyzeSecondBrainHealth(notes.map(_snapshot), { scope });
};

export const generateIndex = async (actor: SanitisedUser): Promise<SecondBrainNoteSummary> =>
  runQueued(_queueKey(actor), async () => {
    const note = await _generateIndex(actor);
    const warning = await _appendLog(actor, "index", `Regenerated ${noteLink(note)}`);
    return _withWarnings(_summary(note), [warning]);
  });

const _daysAgo = (days: number): Date => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - Math.max(0, days - 1));
  return date;
};

export const createReview = async (
  actor: SanitisedUser,
  days: number,
): Promise<SecondBrainNoteSummary> =>
  runQueued(_queueKey(actor), async () => {
    const periodDays = Math.min(365, Math.max(1, Math.round(days || 7)));
    const end = localDate();
    const startDate = _daysAgo(periodDays);
    const start = localDate(startDate);
    const notes = (await _rootNotes(actor))
      .filter((note) => !note.owner || note.owner === actor.username)
      .map(_snapshot);
    const active = notes.filter((note) => {
      const updated = new Date(note.updatedAt).getTime();
      return Number.isFinite(updated) && updated >= startDate.getTime();
    });
    const entries: IndexEntry[] = active
      .filter((note) => {
        const type = noteTypeOf(note.extraMetadata);
        return type !== SecondBrainNoteTypes.CONFIG && type !== SecondBrainNoteTypes.INDEX;
      })
      .map((note) => ({
        uuid: note.uuid,
        title: note.title,
        type: noteTypeOf(note.extraMetadata) || "note",
        category: note.category,
        description: excerptOf(note.content, 120),
      }));
    const title = `${end} - ${periodDays}-Day Review`;
    const content = buildReviewNote({ notes: entries, periodStart: start, periodEnd: end, days: periodDays });
    const folder = secondBrainFolder(SecondBrainNoteTypes.REVIEW);
    await _ensureCategory(folder);
    const target = _generatedTarget(
      await _notesIn(actor, folder),
      folder,
      title,
      SecondBrainNoteTypes.REVIEW,
    );
    const note = target.existing
      ? await _edit(actor, target.existing, content, SecondBrainNoteTypes.REVIEW)
      : await _make(actor, target.title, folder, content);
    const daily = await _appendDailyReview(actor, note);
    const warning = await _appendLog(actor, "review", noteLink(note));
    return _withWarnings(_summary(note), [daily.warning, warning]);
  });

export const ingestSource = async (
  actor: SanitisedUser,
  input: SecondBrainSourceInput,
): Promise<SecondBrainNoteSummary> =>
  runQueued(_queueKey(actor), async () => {
    const rawUrl = (input.url || "").trim();
    const pasted = (input.text || "").trim();
    if (!rawUrl && !pasted) throw new Error("Provide a URL or some text to ingest");

    let title = cleanTitle(input.title || "");
    let text = pasted;
    let url: string | undefined;
    let sourceType = "pasted";
    let description = "";

    if (rawUrl) {
      const page = await fetchReadableSource(rawUrl);
      title = title || page.title;
      text = page.text;
      url = page.url;
      sourceType = "article";
      description = page.description;
    }
    if (!title) title = "Captured source";
    if (!text) throw new Error("No readable text found");

    const contentHash = hashText(`${url || ""}\n${text}`);
    const date = localDate();
    const notes = await _rootNotes(actor);
    const duplicate = notes.find((note) => {
      const type = noteTypeOf(note.extraMetadata);
      return type === SecondBrainNoteTypes.SOURCE && note.extraMetadata?.["content-hash"] === contentHash;
    });
    if (duplicate) {
      const daily = await _appendDailyCapture(actor, duplicate, "source");
      const warning = await _appendLog(actor, "ingest", `Reused ${noteLink(duplicate)}`);
      return _withWarnings(_summary(duplicate), [daily.warning, warning]);
    }

    const folder = secondBrainFolder(SecondBrainNoteTypes.SOURCE);
    await _ensureCategory(folder);
    const titleWithDate = `${date} - ${title}`;
    const note = await _make(
      actor,
      titleWithDate,
      folder,
      buildSourceNote({
        title,
        date,
        text,
        url,
        sourceType,
        description,
        contentHash,
        capturedAt: new Date().toISOString(),
      }),
    );
    const daily = await _appendDailyCapture(actor, note, "source");
    const warning = await _appendLog(actor, "ingest", noteLink(note));
    return _withWarnings(_summary(note), [daily.warning, warning]);
  });

const _topicTitle = (value: string, fallback: string): string => {
  const cleaned = value
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return cleaned || fallback;
};

const _aiContext = async (actor: SanitisedUser, query: string) => {
  const notes = (await _allNotes(actor))
    .filter((note) => !note.owner || note.owner === actor.username)
    .map(_snapshot);
  return selectSecondBrainContext(notes, query);
};

const _uniqueInsightTitle = async (actor: SanitisedUser, title: string): Promise<string> => {
  const folder = secondBrainFolder(SecondBrainNoteTypes.CONCEPT);
  const notes = await _notesIn(actor, folder);
  if (!_find(notes, title, folder)) return title;
  const base = `${title} (${localDate()})`;
  let candidate = base;
  let suffix = 2;
  while (_find(notes, candidate, folder)) {
    candidate = `${base} ${suffix}`;
    suffix += 1;
  }
  return candidate;
};

const _saveInsight = async (
  actor: SanitisedUser,
  title: string,
  content: string,
  type: string,
): Promise<{ note: Note; warnings: SecondBrainOperationWarning[] }> => {
  const folder = secondBrainFolder(SecondBrainNoteTypes.CONCEPT);
  await _ensureCategory(folder);
  const note = await _make(actor, title, folder, content);
  const daily = await _appendDailyThinking(actor, note, type);
  const warning = await _appendLog(actor, type, noteLink(note));
  return { note, warnings: _collectWarnings(daily.warning, warning) };
};

export const ask = async (actor: SanitisedUser, question: string): Promise<SecondBrainAskResult> => {
  const prompt = question.trim();
  if (!prompt) throw new Error("A question is required");
  const { notes, context } = await _aiContext(actor, prompt);
  const answer = cleanModelOutput(
    await chatCompletion(
      askMessages(
        prompt,
        context || "No relevant notes were retrieved from the vault.",
      ),
    ),
  );
  return { answer, sources: notes.map(_hit) };
};

export const synthesize = async (
  actor: SanitisedUser,
  topic = "",
): Promise<SecondBrainInsightResult> => {
  const promptTopic = topic.trim();
  const { notes, context } = await _aiContext(actor, promptTopic);
  if (notes.length === 0) throw new Error("No notes available for synthesis");
  const date = localDate();
  const body = cleanModelOutput(await chatCompletion(synthesisMessages(promptTopic, context)));
  return runQueued(_queueKey(actor), async () => {
    const title = await _uniqueInsightTitle(actor, `Synthesis - ${_topicTitle(promptTopic, date)}`);
    const content = buildSynthesisNote({
      title,
      date,
      topic: promptTopic,
      body,
      sources: notes.map((note) => ({ title: note.title, uuid: note.uuid })),
    });
    const saved = await _saveInsight(actor, title, content, "synthesis");
    return _withWarnings({ note: _summary(saved.note), content }, saved.warnings);
  });
};

export const challenge = async (
  actor: SanitisedUser,
  idea: string,
): Promise<SecondBrainInsightResult> => {
  const promptIdea = idea.trim();
  if (!promptIdea) throw new Error("An idea is required");
  const { notes, context } = await _aiContext(actor, promptIdea);
  if (notes.length === 0) throw new Error("No notes available to challenge the idea");
  const date = localDate();
  const body = cleanModelOutput(await chatCompletion(challengeMessages(promptIdea, context)));
  return runQueued(_queueKey(actor), async () => {
    const title = await _uniqueInsightTitle(actor, `Challenge - ${_topicTitle(promptIdea, date)}`);
    const content = buildChallengeNote({
      title,
      date,
      idea: promptIdea,
      body,
      sources: notes.map((note) => ({ title: note.title, uuid: note.uuid })),
    });
    const saved = await _saveInsight(actor, title, content, "challenge");
    return _withWarnings({ note: _summary(saved.note), content }, saved.warnings);
  });
};

export const reconcile = async (
  actor: SanitisedUser,
  topic = "",
): Promise<SecondBrainInsightResult> => {
  const promptTopic = topic.trim();
  const { notes, context } = await _aiContext(actor, promptTopic);
  if (notes.length === 0) throw new Error("No notes available for reconciliation");
  const date = localDate();
  const body = cleanModelOutput(await chatCompletion(reconciliationMessages(promptTopic, context)));
  return runQueued(_queueKey(actor), async () => {
    const title = await _uniqueInsightTitle(actor, `Reconciliation - ${_topicTitle(promptTopic, date)}`);
    const content = buildReconciliationNote({
      title,
      date,
      topic: promptTopic,
      body,
      sources: notes.map((note) => ({ title: note.title, uuid: note.uuid })),
    });
    const saved = await _saveInsight(actor, title, content, "reconciliation");
    return _withWarnings({ note: _summary(saved.note), content }, saved.warnings);
  });
};

export const exportAll = async (actor: SanitisedUser): Promise<SecondBrainExport> => {
  const notes = await _rootNotes(actor);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    owner: actor.username,
    notes: notes.map((note) => ({
      ..._snapshot(note),
      content: note.encrypted ? "" : note.content || "",
    })),
  };
};


