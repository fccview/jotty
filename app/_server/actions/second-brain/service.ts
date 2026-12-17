import { Modes } from "@/app/_types/enums";
import type { Note, SanitisedUser } from "@/app/_types";
import type {
  SecondBrainAskResult,
  SecondBrainCaptureInput,
  SecondBrainCaptureResult,
  SecondBrainExport,
  SecondBrainHealthReport,
  SecondBrainHealthScope,
  SecondBrainInsightResult,
  SecondBrainNote,
  SecondBrainNoteSummary,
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
import { editNote } from "@/app/_server/actions/note/editor";
import { getNoteById, getUserNotes } from "@/app/_server/actions/note/queries";
import { spliceNote } from "@/app/_server/actions/note/splice";
import { runQueued } from "@/app/_server/actions/lib/concurrency";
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
  formatLogEntry,
  localDate,
  localTime,
  normalizeTitle,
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

const _rootNotes = async (actor: SanitisedUser): Promise<Note[]> => {
  const result = await getUserNotes({
    username: actor.username,
    filter: { type: "category", value: SECOND_BRAIN_ROOT },
  });
  return result.success && result.data ? (result.data as Note[]) : [];
};

const _allNotes = async (actor: SanitisedUser): Promise<Note[]> => {
  const result = await getUserNotes({ username: actor.username });
  return result.success && result.data ? (result.data as Note[]) : [];
};

const _notesIn = async (actor: SanitisedUser, folder: string): Promise<Note[]> => {
  const result = await getUserNotes({
    username: actor.username,
    filter: { type: "category", value: folder },
  });
  return result.success && result.data ? (result.data as Note[]) : [];
};

const _find = (notes: Note[], title: string, category?: string): Note | undefined =>
  notes.find(
    (note) =>
      normalizeTitle(note.title) === normalizeTitle(title) &&
      (!category || note.category === category),
  );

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
): Promise<Note> => {
  const formData = new FormData();
  formData.append("uuid", note.uuid);
  formData.append("title", note.title);
  formData.append("category", note.category || "");
  formData.append("content", content);
  const result = await editNote(actor, formData);
  if (!result.success || !result.data) throw new Error(result.error || "Failed to update note");
  return result.data;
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

const _appendLog = async (
  actor: SanitisedUser,
  action: string,
  detail: string,
): Promise<void> => {
  const note = await _ensureLog(actor);
  const line = formatLogEntry(action, detail, localTime());
  const result = await spliceNote(actor, note.uuid, (body) => ({
    body: appendToSection(body, "Log", line),
  }));
  if (!result.success) console.warn("Second Brain log append failed:", result.error);
};

const _appendDailyCapture = async (
  actor: SanitisedUser,
  title: string,
  noteType: string,
): Promise<Note> => {
  const daily = await _ensureDaily(actor);
  const safe = title.replace(/[\[\]|]/g, "").trim();
  const line = `- ${localTime()} [[${safe}]] (${noteType})`;
  const result = await spliceNote(actor, daily.uuid, (body) => ({
    body: appendToSection(body, "Captures", line),
  }));
  if (!result.success) throw new Error(result.error || "Failed to update today's daily note");
  return daily;
};

const _appendDailyReview = async (
  actor: SanitisedUser,
  title: string,
): Promise<Note> => {
  const daily = await _ensureDaily(actor);
  const safe = title.replace(/[\[\]|]/g, "").trim();
  const result = await spliceNote(actor, daily.uuid, (body) => ({
    body: appendToSection(body, "Reviews", `- ${localTime()} [[${safe}]]`),
  }));
  if (!result.success) throw new Error(result.error || "Failed to update today's daily note");
  return daily;
};

const _appendDailyThinking = async (
  actor: SanitisedUser,
  title: string,
  type: string,
): Promise<Note> => {
  const daily = await _ensureDaily(actor);
  const safe = title.replace(/[\[\]|]/g, "").trim();
  const result = await spliceNote(actor, daily.uuid, (body) => ({
    body: appendToSection(body, "Thinking", `- ${localTime()} [[${safe}]] (${type})`),
  }));
  if (!result.success) throw new Error(result.error || "Failed to update today's daily note");
  return daily;
};

const _overviewOf = (notes: Note[]): SecondBrainOverview => {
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
  const index = notes.find(
    (note) =>
      note.category === secondBrainFolder(SecondBrainNoteTypes.INDEX) &&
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

  return {
    initialized: Boolean(manual || index || daily || notes.length > 0),
    aiConfigured: isAiConfigured(),
    total: notes.length,
    countsByType: counts,
    recent,
    daily: daily ? { uuid: daily.uuid, title: daily.title } : null,
    index: index ? { uuid: index.uuid, title: index.title } : null,
    operatingManual: manual ? { uuid: manual.uuid, title: manual.title } : null,
  };
};

export const overview = async (actor: SanitisedUser): Promise<SecondBrainOverview> =>
  _overviewOf(await _rootNotes(actor));

const _generateIndex = async (actor: SanitisedUser): Promise<Note> => {
  const notes = await _rootNotes(actor);
  const entries: IndexEntry[] = notes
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
  const existing = _find(notes, SECOND_BRAIN_INDEX_TITLE, folder);
  if (existing) return _edit(actor, existing, content);
  return _make(actor, SECOND_BRAIN_INDEX_TITLE, folder, content);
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
    await _appendLog(actor, "init", "Second Brain workspace initialized");
    return _overviewOf(await _rootNotes(actor));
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
      const result = await spliceNote(actor, existing.uuid, (current) => ({
        body: `${current.trimEnd()}\n\n## Update ${date}\n${body}\n`,
      }));
      if (!result.success) throw new Error(result.error || "Failed to update the existing note");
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

    const daily = await _appendDailyCapture(actor, note.title, type);
    await _appendLog(actor, "capture", `[[${note.title}]] (${type})`);
    return { note: _summary(note), daily: { uuid: daily.uuid, title: daily.title } };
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
    await _appendLog(actor, "index", `Regenerated [[${note.title}]]`);
    return _summary(note);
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
    const notes = (await _rootNotes(actor)).map(_snapshot);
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
    const existing = _find(await _notesIn(actor, folder), title, folder);
    const note = existing ? await _edit(actor, existing, content) : await _make(actor, title, folder, content);
    await _appendDailyReview(actor, note.title);
    await _appendLog(actor, "review", `[[${note.title}]]`);
    return _summary(note);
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
      await _appendLog(actor, "ingest", `Reused [[${duplicate.title}]]`);
      return _summary(duplicate);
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
    await _appendDailyCapture(actor, note.title, "source");
    await _appendLog(actor, "ingest", `[[${note.title}]]`);
    return _summary(note);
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
  const notes = (await _allNotes(actor)).map(_snapshot);
  return selectSecondBrainContext(notes, query);
};

const _saveInsight = async (
  actor: SanitisedUser,
  title: string,
  content: string,
  type: string,
): Promise<Note> => {
  const folder = secondBrainFolder(SecondBrainNoteTypes.CONCEPT);
  await _ensureCategory(folder);
  const notes = await _notesIn(actor, folder);
  let noteTitle = title;
  let existing = _find(notes, noteTitle, folder);
  if (existing && existing.extraMetadata?.["auto-generated"] !== true) {
    const base = `${title} (${localDate()})`;
    noteTitle = base;
    let suffix = 2;
    while (_find(notes, noteTitle, folder)) {
      noteTitle = `${base} ${suffix}`;
      suffix += 1;
    }
    existing = undefined;
  }
  const note = existing ? await _edit(actor, existing, content) : await _make(actor, noteTitle, folder, content);
  await _appendDailyThinking(actor, note.title, type);
  await _appendLog(actor, type, `[[${note.title}]]`);
  return note;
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
): Promise<SecondBrainInsightResult> =>
  runQueued(_queueKey(actor), async () => {
    const promptTopic = topic.trim();
    const { notes, context } = await _aiContext(actor, promptTopic);
    if (notes.length === 0) throw new Error("No notes available for synthesis");
    const date = localDate();
    const body = cleanModelOutput(await chatCompletion(synthesisMessages(promptTopic, context)));
    const title = `Synthesis - ${_topicTitle(promptTopic, date)}`;
    const content = buildSynthesisNote({
      title,
      date,
      topic: promptTopic,
      body,
      sources: notes.map((note) => note.title),
    });
    const note = await _saveInsight(actor, title, content, "synthesis");
    return { note: _summary(note), content };
  });

export const challenge = async (
  actor: SanitisedUser,
  idea: string,
): Promise<SecondBrainInsightResult> =>
  runQueued(_queueKey(actor), async () => {
    const promptIdea = idea.trim();
    if (!promptIdea) throw new Error("An idea is required");
    const { notes, context } = await _aiContext(actor, promptIdea);
    if (notes.length === 0) throw new Error("No notes available to challenge the idea");
    const date = localDate();
    const body = cleanModelOutput(await chatCompletion(challengeMessages(promptIdea, context)));
    const title = `Challenge - ${_topicTitle(promptIdea, date)}`;
    const content = buildChallengeNote({
      title,
      date,
      idea: promptIdea,
      body,
      sources: notes.map((note) => note.title),
    });
    const note = await _saveInsight(actor, title, content, "challenge");
    return { note: _summary(note), content };
  });

export const reconcile = async (
  actor: SanitisedUser,
  topic = "",
): Promise<SecondBrainInsightResult> =>
  runQueued(_queueKey(actor), async () => {
    const promptTopic = topic.trim();
    const { notes, context } = await _aiContext(actor, promptTopic);
    if (notes.length === 0) throw new Error("No notes available for reconciliation");
    const date = localDate();
    const body = cleanModelOutput(await chatCompletion(reconciliationMessages(promptTopic, context)));
    const title = `Reconciliation - ${_topicTitle(promptTopic, date)}`;
    const content = buildReconciliationNote({
      title,
      date,
      topic: promptTopic,
      body,
      sources: notes.map((note) => note.title),
    });
    const note = await _saveInsight(actor, title, content, "reconciliation");
    return { note: _summary(note), content };
  });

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


