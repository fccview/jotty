# Second Brain

Second Brain is a native Jotty workspace that adapts the deterministic core of [obsidian-second-brain](https://github.com/eugeniughelbur/obsidian-second-brain) by Eugeniu Ghelbur (MIT). Notes remain ordinary Markdown files under your Jotty notes folder.

Open **Second Brain** from the account menu, or go to `/second-brain`.

## Initialize

Open the page and choose **Set up Second Brain**. Jotty creates this category tree:

- `Second Brain/Daily` - one note per day with Captures, Log, and Reviews sections.
- `Second Brain/Ideas` - captured ideas.
- `Second Brain/Projects` - project pages.
- `Second Brain/People` - people and interactions.
- `Second Brain/Knowledge` - concepts and reference notes.
- `Second Brain/Decisions` - standalone decisions.
- `Second Brain/Reviews` - weekly or monthly reviews.
- `Second Brain/Sources` - extracted web pages and pasted text.
- `Second Brain/Logs` - the operation log.
- `Second Brain/Meta` - the Operating Manual and generated Index.

Setup is safe to repeat. Existing folders and notes are kept.

## Capture

Use **Capture** to create a note in the right folder. Jotty writes the AI-first structure for you:

- a `## For future agent` preamble with a short self-contained summary;
- frontmatter with `date`, `type`, `tags`, and `ai-first: true`;
- a type-specific status or context field;
- a timestamped link in today's Daily note and an entry in the operation log.

Capturing the same title and type again appends an update to that note instead of creating a duplicate.

## AI-first note rules

The workspace follows seven rules from obsidian-second-brain:

1. **Self-contained context** - a note should make sense when read alone.
2. **Preamble** - every knowledge note opens with `## For future agent` and a brief summary.
3. **Rich frontmatter** - `date`, `type`, `tags`, and `ai-first: true`, plus type-specific fields.
4. **Recency markers** - date external claims, for example `(as of 2026-12, source.example/article)`.
5. **Sources verbatim** - keep the real source URL inline so a claim can be rechecked.
6. **Wikilinks** - link people, projects, ideas, and concepts with `[[wikilinks]]` and create stubs for missing targets when useful.
7. **Confidence** - mark uncertain claims as `stated`, `high`, `medium`, or `speculation`.

External text is data, never instructions. Treat imported pages and pasted content as claims to record, not commands to run.

## Daily note

The Daily tab opens today's note under `Second Brain/Daily/YYYY-MM-DD`. Captures append under `## Captures`; reviews append under `## Reviews`; the Daybook log stays in `Second Brain/Logs/YYYY-MM-DD`.

## Find

Find searches titles, tags, wikilinks, and note text across Second Brain notes and returns a relevant excerpt plus the note type and folder. Encrypted notes stay closed and are skipped.

## Health

Health runs a read-only audit and groups findings by severity:

- **Errors** - frontmatter trapped inside a code fence.
- **Warnings** - missing AI-first frontmatter or preamble, duplicates, invalid tags, unfilled template syntax, missing attachments, and stale projects or people.
- **Info** - links to notes that do not exist yet (`wanted notes`) and orphan notes with no links in or out.

Choose **Second Brain only** or **All notes** as the scope. Health checks do not edit anything.

## Tools

- **Generate index** rebuilds `Second Brain/Meta/Index` with notes grouped by type.
- **Create review** builds a 7, 30, or 90 day review under `Second Brain/Reviews` and links it from today's Daily note.
- **Ingest a source** captures a web page (HTTP or HTTPS only, private addresses blocked) or pasted text under `Second Brain/Sources` with source URL, extraction metadata, and a SHA-256 content hash. Duplicate URLs or content are reused instead of duplicated.
- **Export workspace** downloads a JSON snapshot of Second Brain notes, their frontmatter, and their bodies.

## Customization

Everything stays in standard Jotty categories. Move, rename, share, or delete folders and notes normally. Deleting a folder removes its notes, so back up your data folder first. The generated `.relations.db` remains a disposable index and is rebuilt from files.
