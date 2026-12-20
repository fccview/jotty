import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  notes: [] as Record<string, any>[],
  categories: new Set<string>(),
  sequence: 0,
  beforeSplice: null as ((note: Record<string, any>) => void) | null,
}));

vi.mock("@/app/_server/actions/category", () => ({
  getCategories: vi.fn(async () => ({
    success: true,
    data: Array.from(state.categories).map((path) => ({
      name: path.split("/").pop() || path,
      path,
      count: 0,
      level: path.split("/").length - 1,
    })),
  })),
  createCategory: vi.fn(async (formData: FormData) => {
    const name = formData.get("name") as string;
    const parent = formData.get("parent") as string;
    const path = parent ? `${parent}/${name}` : name;
    state.categories.add(path);
    return { success: true, data: { name, count: 0 } };
  }),
}));

vi.mock("@/app/_server/actions/note/creator", async () => {
  const { extractYamlMetadata } = await import("@/app/_utils/yaml-metadata-utils");
  return {
    makeNote: vi.fn(async (actor: { username: string }, formData: FormData) => {
      const title = formData.get("title") as string;
      const category = formData.get("category") as string;
      const raw = formData.get("rawContent") as string;
      const parsed = extractYamlMetadata(raw);
      state.sequence += 1;
      const note = {
        id: `note-${state.sequence}`,
        uuid: `00000000-0000-4000-8000-${String(state.sequence).padStart(12, "0")}`,
        title,
        content: parsed.contentWithoutMetadata.trim(),
        category,
        owner: actor.username,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        tags: Array.isArray(parsed.metadata.tags) ? parsed.metadata.tags : [],
        extraMetadata: parsed.metadata,
      };
      state.notes.push(note);
      return { success: true, data: note };
    }),
  };
});

vi.mock("@/app/_server/actions/note/editor", async () => {
  const { extractYamlMetadata } = await import("@/app/_utils/yaml-metadata-utils");
  return {
    editNote: vi.fn(async (_actor: unknown, formData: FormData) => {
      const uuid = formData.get("uuid") as string;
      const note = state.notes.find((entry) => entry.uuid === uuid);
      if (!note) return { error: "Note not found" };
      const parsed = extractYamlMetadata(formData.get("content") as string);
      note.content = parsed.contentWithoutMetadata.trim();
      note.extraMetadata = { ...note.extraMetadata, ...parsed.metadata };
      note.tags = Array.isArray(parsed.metadata.tags) ? parsed.metadata.tags : note.tags;
      note.updatedAt = new Date().toISOString();
      return { success: true, data: note };
    }),
  };
});

vi.mock("@/app/_server/actions/note/queries", () => ({
  getUserNotes: vi.fn(async (options: { filter?: { value: string } }) => {
    const prefix = options.filter?.value;
    const data = state.notes.filter(
      (note) => !prefix || note.category === prefix || note.category.startsWith(`${prefix}/`),
    );
    return { success: true, data };
  }),
  getNoteById: vi.fn(async (uuid: string) => state.notes.find((note) => note.uuid === uuid)),
}));

vi.mock("@/app/_server/actions/note/splice", () => ({
  SPLICE_UNCHANGED: "Nothing to change",
  spliceNote: vi.fn(
    async (
      _actor: unknown,
      uuid: string,
      edit: (
        body: string,
        metadata: Record<string, unknown>,
      ) => {
        body?: string;
        metadata?: Record<string, unknown>;
        error?: string;
      },
    ) => {
      const note = state.notes.find((entry) => entry.uuid === uuid);
      if (!note) return { success: false, error: "Note not found" };
      if (note.encrypted) return { success: false, error: "Encrypted notes stay closed" };
      state.beforeSplice?.(note);
      const result = edit(note.content, note.extraMetadata || {});
      if (result.error) return { success: false, error: result.error };
      note.content = result.body ?? note.content;
      if (result.metadata) {
        note.extraMetadata = { ...note.extraMetadata, ...result.metadata };
        if (Array.isArray(result.metadata.tags)) note.tags = result.metadata.tags;
      }
      note.updatedAt = new Date().toISOString();
      return { success: true, data: { uuid, title: note.title, category: note.category, tags: note.tags, managed: false } };
    },
  ),
}));

vi.mock("@/app/_utils/second-brain/url", () => ({
  fetchReadableSource: vi.fn(async (url: string) => ({
    title: "Remote memory article",
    description: "A page about memory",
    text: "Persistent memory for agents.",
    url,
  })),
  hashText: vi.fn((value: string) => `hash-${value.length}`),
}));

vi.mock("@/app/_utils/second-brain/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/_utils/second-brain/ai")>();
  return {
    ...actual,
    isAiConfigured: () => true,
    chatCompletion: vi.fn(async () => "## Pattern\nA pattern across the notes."),
  };
});

import * as brain from "@/app/_server/actions/second-brain/service";
import { chatCompletion } from "@/app/_utils/second-brain/ai";
import { localDate } from "@/app/_utils/second-brain/format";
import { SecondBrainNoteTypes } from "@/app/_types/second-brain";

const actor = { username: "alice" } as any;

describe("second brain service", () => {
  beforeEach(() => {
    state.notes = [];
    state.categories = new Set();
    state.sequence = 0;
    state.beforeSplice = null;
  });

  it("initializes the folder tree, manual, daily note, index, and log", async () => {
    const overview = await brain.initialize(actor);

    expect(state.categories.has("Second Brain")).toBe(true);
    expect(state.categories.has("Second Brain/Ideas")).toBe(true);
    expect(state.categories.has("Second Brain/Meta")).toBe(true);
    expect(overview.initialized).toBe(true);
    expect(overview.operatingManual?.title).toBe("Operating Manual");
    expect(overview.index?.title).toBe("Index");
    expect(overview.daily?.title).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("captures a note, updates the daily note and log, and upserts duplicates", async () => {
    const first = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Voice capture",
      body: "A small idea about voice memos.",
      tags: "voice, product",
    });
    expect(first.note.category).toBe("Second Brain/Ideas");
    expect(first.note.type).toBe("idea");

    const created = state.notes.find((note) => note.uuid === first.note.uuid)!;
    expect(created.content).toContain("## For future agent");
    expect(created.content).toContain("A small idea about voice memos.");

    const daily = state.notes.find((note) => note.uuid === first.daily?.uuid)!;
    expect(daily.content).toContain(`[Voice capture](/note/${first.note.uuid}) (idea)`);
    const log = state.notes.find((note) => note.title !== "Voice capture" && note.content.includes("capture |"));
    expect(log?.content).toContain(`[Voice capture](/note/${first.note.uuid})`);

    const second = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Voice capture",
      body: "Follow-up context.",
    });
    expect(second.note.uuid).toBe(first.note.uuid);
    expect(state.notes.filter((note) => note.title === "Voice capture")).toHaveLength(1);
    expect(state.notes.find((note) => note.uuid === first.note.uuid)!.content).toContain("## Update");
  });

  it("generates an index, review, find results, health report, and export", async () => {
    const project = await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Tide Gateway",
      body: "Ship the gateway. Links [[Voice capture]].",
    });
    const idea = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Voice capture",
      body: "Idea.",
    });

    const index = await brain.generateIndex(actor);
    expect(index.category).toBe("Second Brain/Meta");
    const indexNote = state.notes.find((note) => note.uuid === index.uuid)!;
    expect(indexNote.content).toContain(`[Tide Gateway](/note/${project.note.uuid})`);
    expect(indexNote.content).toContain(`[Voice capture](/note/${idea.note.uuid})`);

    const review = await brain.createReview(actor, 7);
    expect(review.category).toBe("Second Brain/Reviews");
    expect(state.notes.find((note) => note.uuid === review.uuid)!.content).toContain(`[Tide Gateway](/note/${project.note.uuid})`);

    const hits = await brain.find(actor, "tide");
    expect(hits.some((hit) => hit.title === "Tide Gateway")).toBe(true);

    const report = await brain.health(actor, "second-brain");
    expect(report.summary.scanned).toBeGreaterThan(0);
    expect(report.findings.some((finding) => finding.code === "missing-preamble")).toBe(false);

    const exported = await brain.exportAll(actor);
    expect(exported.owner).toBe("alice");
    expect(exported.notes.some((note) => note.title === "Tide Gateway")).toBe(true);
    expect(exported.notes.every((note) => note.category.startsWith("Second Brain"))).toBe(true);
  });

  it("ingests a URL once and reuses duplicate sources", async () => {
    const first = await brain.ingestSource(actor, { url: "https://example.com/memory" });
    expect(first.category).toBe("Second Brain/Sources");
    expect(first.title).toContain("Remote memory article");
    const source = state.notes.find((note) => note.uuid === first.uuid)!;
    expect(source.content).toContain("Persistent memory for agents.");
    expect(source.extraMetadata["source-url"]).toBe("https://example.com/memory");

    const second = await brain.ingestSource(actor, { url: "https://example.com/memory" });
    expect(second.uuid).toBe(first.uuid);
    expect(state.notes.filter((note) => note.title.includes("Remote memory article"))).toHaveLength(1);

    const daily = state.notes.find((note) => note.extraMetadata?.type === "daily")!;
    daily.content = daily.content.split("\n").filter((line: string) => !line.includes(first.uuid)).join("\n");
    await brain.ingestSource(actor, { url: "https://example.com/memory" });
    expect(daily.content).toContain(`[${first.title}](/note/${first.uuid})`);
  });

  it("repairs a missing Daily capture when the UUID only appears in another section", async () => {
    const first = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Section scoped link",
      body: "The capture link should be checked inside its own section.",
    });
    const daily = state.notes.find((note) => note.uuid === first.daily?.uuid)!;
    daily.content = daily.content
      .split("\n")
      .filter((line: string) => !line.includes(first.note.uuid))
      .join("\n")
      .replace(
        "## Log",
        `## Log\n- **12:00** - capture | [Section scoped link](/note/${first.note.uuid})`,
      );

    await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Section scoped link",
      body: "The capture link should be checked inside its own section.",
    });

    const captures = daily.content.split("## Captures")[1].split("\n## ")[0];
    expect(captures).toContain(`/note/${first.note.uuid}`);
  });

  it("ignores fenced headings when deduplicating Daily links", async () => {
    const first = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Fenced daily link",
      body: "Fenced headings should not affect Daily link checks.",
    });
    const daily = state.notes.find((note) => note.uuid === first.daily?.uuid)!;
    const originalDaily = daily.content;
    const occurrences = () =>
      (daily.content.match(new RegExp(first.note.uuid, "g")) || []).length;

    expect(occurrences()).toBe(1);
    daily.content = daily.content.replace(
      "## Captures",
      "```md\n## Captures\n- fake\n```\n\n## Captures",
    );
    await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Fenced daily link",
      body: "Fenced headings should not affect Daily link checks.",
    });
    expect(occurrences()).toBe(1);

    daily.content = originalDaily.replace(
      "## Captures\n",
      "## Captures\n```md\n## Fake heading\ninside\n```\n",
    );
    await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Fenced daily link",
      body: "Fenced headings should not affect Daily link checks.",
    });
    expect(occurrences()).toBe(1);
  });

  it("preserves hand-written Index and Review notes while updating generated artifacts", async () => {
    const now = new Date().toISOString();
    const handwrittenIndex = {
      id: "handwritten-index",
      uuid: "11111111-1111-4111-8111-111111111111",
      title: "Index",
      category: "Second Brain/Meta",
      content: "My hand-written index.",
      owner: "alice",
      createdAt: now,
      updatedAt: now,
      tags: [],
      extraMetadata: { type: "second-brain-index" },
    };
    const reviewTitle = `${localDate()} - 7-Day Review`;
    const handwrittenReview = {
      id: "handwritten-review",
      uuid: "22222222-2222-4222-8222-222222222222",
      title: reviewTitle,
      category: "Second Brain/Reviews",
      content: "My hand-written review.",
      owner: "alice",
      createdAt: now,
      updatedAt: now,
      tags: [],
      extraMetadata: { type: "review" },
    };
    state.notes.push(handwrittenIndex, handwrittenReview);

    const overview = await brain.initialize(actor);
    expect(handwrittenIndex.content).toBe("My hand-written index.");
    expect(overview.index?.title).toBe("Index (generated)");
    const generatedIndex = state.notes.find((note) => note.uuid === overview.index?.uuid)!;
    expect(generatedIndex.extraMetadata?.type).toBe("second-brain-index");

    const review = await brain.createReview(actor, 7);
    expect(handwrittenReview.content).toBe("My hand-written review.");
    expect(review.title).toBe(`${reviewTitle} (generated)`);

    const regeneratedIndex = await brain.generateIndex(actor);
    expect(regeneratedIndex.uuid).toBe(generatedIndex.uuid);
    expect(handwrittenIndex.content).toBe("My hand-written index.");

    const repeatedReview = await brain.createReview(actor, 7);
    expect(repeatedReview.uuid).toBe(review.uuid);
    expect(handwrittenReview.content).toBe("My hand-written review.");
    expect(
      state.notes.filter(
        (note) =>
          note.extraMetadata?.type === "second-brain-index" &&
          note.extraMetadata?.["auto-generated"] === true,
      ),
    ).toHaveLength(1);
  });

  it("refuses to replace a generated note if its type changes during the splice", async () => {
    await brain.initialize(actor);
    const index = state.notes.find(
      (note) => note.extraMetadata?.type === "second-brain-index",
    )!;
    expect(index.extraMetadata?.["auto-generated"]).toBe(true);
    state.beforeSplice = (note) => {
      if (note.uuid !== index.uuid) return;
      note.extraMetadata = { ...note.extraMetadata, type: "note" };
      note.content = "Hand-written body under the index title.";
    };

    await expect(brain.generateIndex(actor)).rejects.toThrow("generated artifact");
    expect(index.content).toBe("Hand-written body under the index title.");
  });

  it("excludes shared notes from generated indexes", async () => {
    await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Owned index source",
      body: "Owned content for the index.",
    });
    const now = new Date().toISOString();
    state.notes.push({
      id: "shared-index-source",
      uuid: "44444444-4444-4444-8444-444444444444",
      title: "Shared mounted project",
      category: "Second Brain/Projects",
      content: "## For future agent\nShared excerpt that must not enter the index.",
      owner: "bob",
      createdAt: now,
      updatedAt: now,
      tags: ["project"],
      extraMetadata: {
        date: localDate(),
        type: SecondBrainNoteTypes.PROJECT,
        "ai-first": true,
      },
    });

    const index = await brain.generateIndex(actor);
    const content = state.notes.find((note) => note.uuid === index.uuid)!.content;
    expect(content).toContain("Owned index source");
    expect(content).not.toContain("Shared mounted project");
    expect(content).not.toContain("Shared excerpt that must not enter the index");
  });

  it("excludes shared notes from generated reviews", async () => {
    await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Owned review source",
      body: "Owned content for the review.",
    });
    const now = new Date().toISOString();
    state.notes.push({
      id: "shared-review-source",
      uuid: "33333333-3333-4333-8333-333333333333",
      title: "Shared secret project",
      category: "Second Brain/Projects",
      content: "## For future agent\nShared excerpt that must not be copied.",
      owner: "bob",
      createdAt: now,
      updatedAt: now,
      tags: ["project"],
      extraMetadata: {
        date: localDate(),
        type: SecondBrainNoteTypes.PROJECT,
        "ai-first": true,
      },
    });

    const review = await brain.createReview(actor, 7);
    const content = state.notes.find((note) => note.uuid === review.uuid)!.content;
    expect(content).toContain("Owned review source");
    expect(content).not.toContain("Shared secret project");
    expect(content).not.toContain("Shared excerpt that must not be copied");
  });

  it("lists only notes in the requested overview category, newest first", async () => {
    const olderIdea = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Older idea",
      body: "First idea.",
    });
    const newerIdea = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Newer idea",
      body: "Second idea.",
    });
    const project = await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Tide project",
      body: "A project.",
    });
    await brain.capture(actor, {
      type: SecondBrainNoteTypes.PERSON,
      title: "Sarah Chen",
      body: "A person.",
    });
    await brain.capture(actor, {
      type: SecondBrainNoteTypes.CONCEPT,
      title: "Knowledge note",
      body: "A concept.",
    });
    state.notes.find((note) => note.uuid === olderIdea.note.uuid)!.updatedAt =
      "2026-12-18T10:00:00.000Z";
    state.notes.find((note) => note.uuid === newerIdea.note.uuid)!.updatedAt =
      "2026-12-18T12:00:00.000Z";

    const ideas = await brain.byType(actor, SecondBrainNoteTypes.IDEA);
    expect(ideas.map((note) => note.uuid)).toEqual([
      newerIdea.note.uuid,
      olderIdea.note.uuid,
    ]);
    expect(ideas.every((note) => note.type === SecondBrainNoteTypes.IDEA)).toBe(true);

    const projects = await brain.byType(actor, SecondBrainNoteTypes.PROJECT);
    expect(projects.map((note) => note.uuid)).toEqual([project.note.uuid]);
  });

  it("asks, synthesizes, challenges, and reconciles with AI context", async () => {
    const project = await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Tide Gateway",
      body: "Ship the gateway. Links [[Voice capture]].",
    });

    const ask = await brain.ask(actor, "tide gateway");
    expect(ask.answer).toContain("Pattern");
    expect(ask.sources.some((source) => source.title === "Tide Gateway")).toBe(true);

    const synthesis = await brain.synthesize(actor, "tide");
    expect(synthesis.note.category).toBe("Second Brain/Knowledge");
    expect(synthesis.note.type).toBe("synthesis");
    expect(synthesis.content).toContain("## Sources");
    expect(synthesis.content).toContain(`[Tide Gateway](/note/${project.note.uuid})`);

    const challenge = await brain.challenge(actor, "tide gateway");
    expect(challenge.note.type).toBe("challenge");
    expect(challenge.content).toContain("challenge note");

    const reconciliation = await brain.reconcile(actor, "tide");
    expect(reconciliation.note.type).toBe("reconciliation");
    expect(reconciliation.content).toContain("reconciliation report");

    const daily = state.notes.find((note) => note.extraMetadata?.type === "daily")!;
    expect(daily.content).toContain("## Thinking");
    expect(daily.content).toContain(`[Synthesis - tide](/note/${synthesis.note.uuid}) (synthesis)`);
    expect(daily.content).toContain(`[Challenge - tide gateway](/note/${challenge.note.uuid}) (challenge)`);

    const firstSynthesis = state.notes.find((note) => note.uuid === synthesis.note.uuid)!;
    const originalContent = firstSynthesis.content;
    const secondSynthesis = await brain.synthesize(actor, "tide");
    expect(secondSynthesis.note.uuid).not.toBe(synthesis.note.uuid);
    expect(firstSynthesis.content).toBe(originalContent);
  });

  it("refuses to regenerate an encrypted index note", async () => {
    await brain.initialize(actor);
    const index = state.notes.find((note) => note.extraMetadata?.type === "second-brain-index")!;
    index.encrypted = true;
    await expect(brain.generateIndex(actor)).rejects.toThrow("Encrypted");
  });

  it("works without a prior explicit init and creates only what a capture needs", async () => {
    const result = await brain.capture(actor, {
      type: SecondBrainNoteTypes.PERSON,
      title: "Sarah Chen",
      body: "Works on the gateway.",
    });
    expect(result.note.category).toBe("Second Brain/People");
    expect(state.categories.has("Second Brain/People")).toBe(true);
    expect(state.categories.has("Second Brain/Daily")).toBe(true);
    expect(state.categories.has("Second Brain/Logs")).toBe(true);
  });

  it("keeps workspace initialization after today's daily note is gone", async () => {
    await brain.initialize(actor);
    const daily = state.notes.find((note) => note.extraMetadata?.type === "daily")!;
    daily.title = "2000-01-01";

    const overview = await brain.overview(actor);
    expect(overview.initialized).toBe(true);
    expect(overview.daily).toBeNull();
    expect(overview.operatingManual?.title).toBe("Operating Manual");
    expect(overview.index?.title).toBe("Index");
  });

  it("persists newly generated metadata when regenerating the index", async () => {
    await brain.initialize(actor);
    const index = state.notes.find((note) => note.extraMetadata?.type === "second-brain-index")!;
    index.extraMetadata = { ...index.extraMetadata, date: "2000-01-01" };

    await brain.generateIndex(actor);

    expect(index.extraMetadata.date).toBe(localDate());
    expect(index.extraMetadata.type).toBe("second-brain-index");
  });

  it("returns saved captures with a warning when the operation log stays encrypted", async () => {
    await brain.initialize(actor);
    const log = state.notes.find((note) => note.extraMetadata?.type === "log")!;
    const before = log.content;
    log.encrypted = true;

    const saved = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Partial save",
      body: "The note should still report as saved.",
    });

    expect(saved.warnings).toContain("log-not-updated");
    expect(saved.note.title).toBe("Partial save");
    expect(state.notes.some((note) => note.title === "Partial save")).toBe(true);
    expect(log.content).toBe(before);
    const daily = state.notes.find((note) => note.extraMetadata?.type === "daily")!;
    expect(daily.content).toContain("Partial save");
  });

  it("returns saved results with daily warnings when today's daily note is encrypted", async () => {
    await brain.initialize(actor);
    const daily = state.notes.find((note) => note.extraMetadata?.type === "daily")!;
    daily.encrypted = true;
    const dailyBefore = daily.content;

    const captured = await brain.capture(actor, {
      type: SecondBrainNoteTypes.IDEA,
      title: "Daily locked note",
      body: "This note still saves when the daily note is locked.",
    });
    expect(captured.note.title).toBe("Daily locked note");
    expect(captured.daily?.uuid).toBe(daily.uuid);
    expect(captured.warnings).toContain("daily-not-updated");

    const review = await brain.createReview(actor, 7);
    expect(review.title).toContain("7-Day Review");
    expect(review.warnings).toContain("daily-not-updated");

    const ingested = await brain.ingestSource(actor, {
      title: "Pasted source",
      text: "Pasted article body.",
    });
    expect(ingested.title).toContain("Pasted source");
    expect(ingested.warnings).toContain("daily-not-updated");

    const duplicate = await brain.ingestSource(actor, {
      title: "Pasted source",
      text: "Pasted article body.",
    });
    expect(duplicate.uuid).toBe(ingested.uuid);
    expect(duplicate.warnings).toContain("daily-not-updated");

    const synthesis = await brain.synthesize(actor, "daily locked");
    expect(synthesis.note.type).toBe("synthesis");
    expect(synthesis.warnings).toContain("daily-not-updated");
    expect(state.notes.some((note) => note.title === synthesis.note.title)).toBe(true);
    expect(daily.content).toBe(dailyBefore);
  });

  it("limits AI context to notes owned by the acting user", async () => {
    const owned = await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Owned tide plan",
      body: "Tide gateway details.",
    });
    const shared = await brain.capture(actor, {
      type: SecondBrainNoteTypes.PROJECT,
      title: "Shared tide secret",
      body: "Tide gateway shared secret.",
    });
    const sharedNote = state.notes.find((note) => note.uuid === shared.note.uuid)!;
    sharedNote.owner = "bob";
    vi.mocked(chatCompletion).mockClear();

    await brain.ask(actor, "tide gateway");

    expect(chatCompletion).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(vi.mocked(chatCompletion).mock.calls[0]);
    expect(sent).toContain("Owned tide plan");
    expect(sent).toContain("Tide gateway details.");
    expect(sent).not.toContain('title=\"Shared tide secret\"');
    expect(sent).not.toContain("Tide gateway shared secret.");
    expect(owned.note.title).toBe("Owned tide plan");
  });

  it("requires a title and body for capture", async () => {
    await expect(brain.capture(actor, { type: SecondBrainNoteTypes.IDEA, title: "", body: "x" })).rejects.toThrow();
    await expect(brain.capture(actor, { type: SecondBrainNoteTypes.IDEA, title: "x", body: "" })).rejects.toThrow();
  });
});
