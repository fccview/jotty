# Workflow and command map

This maps the 53 commands in obsidian-second-brain onto Jotty. Native features are built into Jotty; "existing Jotty" means use Jotty's notes, checklists, Kanban, search, sharing, or history instead of rebuilding them; "external/future" has no ported implementation.

## Native Second Brain actions

| Upstream command | Jotty equivalent |
|---|---|
| `/obsidian-init` | `/second-brain` → **Set up Second Brain** (`initializeSecondBrain`) |
| `/obsidian-capture` | Capture tab (`captureSecondBrain`) |
| `/obsidian-daily` | Daily tab (`openSecondBrainDaily`) |
| `/obsidian-find` | Find tab (`findSecondBrain`) |
| `/obsidian-health` | Health tab (`scanSecondBrainHealth`) |
| `/obsidian-export` | Tools → **Download JSON** (`exportSecondBrain`) |
| `/obsidian-review` / `/obsidian-recap` | Tools → **Create review** for 7, 30, or 90 days (`createSecondBrainReview`) |
| `/obsidian-ingest` (URL or pasted text) | Tools → **Ingest a source** (`ingestSecondBrainSource`) |
| `/obsidian-synthesize` | Think → **Synthesize** (`synthesizeSecondBrain`) |
| `/obsidian-challenge` | Think → **Challenge** (`challengeSecondBrain`) |
| `/obsidian-reconcile` | Think → **Reconcile** (`reconcileSecondBrain`) |
| `/obsidian-ask` (new convenience) | Think → **Ask** (`askSecondBrain`) |

Generated notes append to the Daily note and operation log. Think actions need the optional `SECOND_BRAIN_AI_*` configuration and save proposals under `Knowledge`; they do not rewrite source notes.

## Use existing Jotty features

| Upstream command | Use in Jotty |
|---|---|
| `/obsidian-task`, `/obsidian-board`, `/obsidian-board-hygiene` | Native checklists and Kanban boards. Place overdue cards, statuses, due dates, and recurring items in Jotty's existing task system. |
| `/obsidian-recurring` | Native checklist recurrence rules. |
| `/obsidian-person`, `/obsidian-project`, `/obsidian-decide` | Capture the relevant type from the Second Brain Capture tab, or create a normal note with the schema from `references/ai-first-rules.md`. |
| `/obsidian-log` | Add a timestamped entry to today's `Second Brain/Logs/YYYY-MM-DD` and mention it in the Daily note. |
| `/obsidian-save` | Create or update the relevant `idea`, `person`, `project`, `decision`, or `concept` notes from the conversation, then link them from the Daily note. Search before creating. |
| `/obsidian-world` | Read the Operating Manual, Index, recent Daily/Log notes, and relevant search/Brain results, then summarize the current state. |
| `/obsidian-checkin` | Review stale `person` or `project` notes, ask the owner to confirm facts, and update `last-checked` only after confirmation. |
| `/obsidian-reindex`, `/obsidian-retrieval-eval` | Admin reindex of Jotty relations and normal search evaluation. Do not build a second index. |
| `/obsidian-undo` | Use Jotty note history to restore a prior version. No git checkpoint refs are used. |
| `/obsidian-visualize` | Use Jotty's existing Brain graph. |
| `/obsidian-merge` | Review duplicate notes from Health, merge content with note history and owner confirmation, and keep one canonical note. |
| `/obsidian-correct`, `/obsidian-learn` | Use the note history and Health findings; record durable lessons as normal notes or `## For future agent` guidance. |
| `/obsidian-workflow`, `/obsidian-graduate` | Create structured notes under `Knowledge` or `Projects` following the schemas; link them from Daily. |

## Think actions vs external agent workflows

The built-in **Think** tab supports exactly four actions: **Ask**, **Synthesize**, **Challenge**, and **Reconcile**. Ask answers without saving; the other three save new proposal notes under `Knowledge` when an OpenAI-compatible provider is configured. It does not execute the upstream command names below. Entering `/obsidian-brainstorm` into Ask is just a question, not a brainstorm workflow.

These upstream commands are **external-agent workflows**: an MCP/API agent reads Jotty notes, cites them, and saves a proposal note under `Knowledge` (except `/obsidian-decide`, which saves its decision record under `Decisions`):

- `/obsidian-brainstorm`, `/obsidian-panel`, `/obsidian-connect`, `/obsidian-emerge`, `/obsidian-distill`, `/vault-deep-synthesis`, `/idea-discovery`, `/obsidian-decide` (decision record), `/obsidian-graduate`.
- `/obsidian-challenge`, `/obsidian-synthesize`, `/obsidian-reconcile` when the agent needs a richer long-form run than the Think tab.
- `/obsidian-correct` and `/obsidian-learn` only when the owner asks to maintain rules or lesson notes; keep a human confirmation step.

For a reconcile-style run: search closely related notes, quote both sides of each claimed conflict, and drop findings that cannot be quoted. Save the report under `Second Brain/Knowledge` as `type: reconciliation`; do not silently rewrite the conflicting notes.

## External or future

No implementation is ported for:

- Research providers: `/research`, `/research-deep`, `/notebooklm`, `/x-read`, `/x-pulse`, `/youtube`, `/podcast`. Jotty's source ingestion covers plain URLs and pasted text only. Do not call a paid provider unless the operator configured one and asked for it.
- Capture pipelines: `/obsidian-catchup`, Telegram journal, audio transcription, source image OCR, and document conversion.
- `/obsidian-calendar`: Google Calendar MCP is not integrated.
- `/crew`: no shared multi-agent logbook or hooks.
- `/obsidian-architect`, `/obsidian-upgrade`, `/create-command`, `/notebooklm`, `/obsidian-reindex` research variants, and semantic retrieval evaluation.
- Autonomous scheduled runs. An operator can call Jotty's REST API or MCP from their own scheduler, but Jotty ships no background agent job for Second Brain.

Do not imply these exist in UI copy or docs. Add them as separate scoped features with tests if requested.
