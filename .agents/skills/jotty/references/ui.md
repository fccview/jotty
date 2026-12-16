# UI

Server page fetches, passes props into a `"use client"` `*PageClient`. Do not fetch in a new client wrapper what the page already can pass down.

## Where things live

Feature UI: `app/_components/FeatureComponents/<Feature>/`
Shared cards, modals, inputs: `app/_components/GlobalComponents/`

Reuse what is there. A second modal stack or a one-off button with inline styles is how the UI starts looking like five apps. Global buttons and form elements already exist.

Icons are `hugeicons-react` and `@hugeicons/react`. Do not mix in another icon set.

Themes are CSS variables via `next-themes` and `ThemeProvider`. Do not hardcode colours. Dark is the design default. Check light if you change layout.

DnD is `@dnd-kit`. Toasts are `useToast()` from `ToastProvider`. Short, past tense, translated.

## Zustand

Local UI only. User, settings and sharing live in `AppModeProvider`. Notes and checklists are fetched by whatever shows them. If you put server data in a store you now have two sources and they will drift.

Subscribe with a selector (`useSidebarStore((s) => s.sidebarWidth)`). A whole-store subscription re-renders on every change, and the sidebar store changes on every scroll.

Files end in `-store.ts`, export `useXxxStore`. Persist is opt-in.

Existing:

- `ui-store` is `isDragging` only
- `settings-store` holds theme and `viewMode` (card / list / grid), persisted
- `sidebar-store` collapsed categories/tags and width, persisted. `scrollTop`, `mode` and `search` are not. The notes and checklists sidebar keeps its scroll in `useSidebarAnchor` instead, a row key plus offset per mode, because a pixel offset drifts when rows above it change
- `sidebar-rows-store` sidebar pages fetched per folder, keyed by stamp, not persisted
- `notes-store` and `editor-activity-store` for editor UI flags
- `modal-store`, `dnd/drag-store`
- `return-path-store` where to go back to, persisted in `sessionStorage`
- `theme-studio-store` the theme draft being edited, its undo/redo history and dock, persisted

`modal-store` writes `localStorage` itself, not zustand persist. Extend one of these if the need overlaps. A new store needs a reason.

## Settings pages

A settings tab is a route at `app/(loggedInRoutes)/settings/<tab>/page.tsx`, a component in `FeatureComponents/Profile/Parts/<Name>Tab.tsx` (or `Admin/Parts/` for admin), and an item in `SettingsSidebar`. Name the client half `<Name>TabClient.tsx` only when a server `<Name>Tab.tsx` already sits next to it.

Build it from the pieces the other tabs use:

- a section is `FormWrapper` with `collapsible`. Its `action` slot holds a header button
- a row is `Label` above the control, then the error, then the description. Errors are `text-md lg:text-sm text-destructive`, descriptions `text-md lg:text-sm text-muted-foreground`
- going back to the default is the small `settings.default` text link next to the label, like `PreferenceSlider`, not a new Reset button
- buttons are `Button` with its variants and sizes
- user preferences read and write through `usePreferenceSettings`, which validates, saves and broadcasts

Look in `common.*` and `settings.*` before you add a translation key. "Reset", "Reset All" and "Default" already exist.

Keys on screen are `<kbd>`. Inside rendered markdown, `.prose kbd` styles them. Anywhere else use the `jotty-kbd` class, which shares that rule. Write keys the way `howto/SHORTCUTS.md` does: `⌘ Cmd`, `Shift`, `⌥ Option` on a Mac, `Ctrl`, `Shift`, `Alt` elsewhere, joined by `+`. `comboKeys` in `shortcut-utils` returns them in that form.

## Big libraries

Assume somebody has a million notes. A client component gets a page, not the library. List pages page on the server (`useServerBrowse`), pickers ask the server and cap their results, so a search box inside a picker searches the server too, not just what it was handed.

The sidebar is rows (`sidebar-tree-utils`), seeded by the layout's snapshot and fetched a folder page at a time from `/api/ui/sidebar`. It renders as a plain list up to `SIDEBAR_VIRTUAL_THRESHOLD` rows and virtualises past that. Folders start open. Its search link filters the tree in place. It is not Cmd+K.

## i18n

`next-intl` 4. Client: `useTranslations()`. Server: `getTranslations()` from `next-intl/server`.

Add keys to `app/_translations/en.json`. That file has to be complete. The other locales fall back. Filling them in is community work. Klingon and pirate are real files, not jokes you skip.

No hardcoded user-facing strings. No concatenating translated bits. ICU placeholders: `t("welcome", { name })`. Rich text uses `t.rich()`, not `dangerouslySetInnerHTML` on a translation.

Operator docs: `howto/TRANSLATIONS.md`. Custom override file via env is an instance thing, not how you ship a feature.

## Shortcuts

Every shortcut has an id in `ShortcutId` (`_types/shortcuts.ts`) and an entry in `SHORTCUTS` (`_consts/shortcuts.ts`) with its scope, default combo and label key. Users override them from Settings > Shortcuts. Only the overrides are stored, as `user.shortcuts`. `useShortcutBindings` gives the live bindings and a `labelOf(id)` for tooltips and hints. Never hardcode a combo or a `⌘` in a label.

Combos are strings like `Mod+Alt+Shift+KeyK`, modifiers in that order, `Mod` meaning Cmd on a Mac and Ctrl elsewhere. Letters follow the user's keyboard layout, everything else the physical key.

Page shortcuts go through `useShortcuts([{ id, handler }])`. The scope decides where they fire: `browse` stays quiet while the user types, `editor` only fires while they type. Editor formatting and table commands live in the `BoundShortcuts` Tiptap extension, which also stops Tiptap's built-in keys from stealing a combo the user gave to something else. The Markdown textarea checks the same bindings in `SyntaxHighlightedEditor`.

A new shortcut is a `ShortcutId`, a `SHORTCUTS` entry, a label in `en.json` and a row in `howto/SHORTCUTS.md`. The default tests fail if its default clashes with another one in an overlapping scope.

Operator list: `howto/SHORTCUTS.md`.

## PWA

Serwist, `app/sw.ts`, registered by `GlobalComponents/Pwa/ServiceWorkerRegister.tsx` against `/api/serwist/sw.js`. Do not cache authenticated API responses in the worker. Do not queue mutations offline unless you are building that feature for real, end to end.

The sidebar's offline copy is the exception, and it is not in the service worker. `_workers/sidebar-offline.worker.ts` stores it in IndexedDB (`_utils/offline/sidebar-cache.ts`) while online, refreshes it after edits, and the login page clears it.

## Pages worth naming correctly

`NotesPageClient`, `KanbanPageClient`, checklist home clients. `NoteClient` / checklist detail clients are the item views. The `PageClient` suffix is the list/shell. Do not name a new nested widget `SomethingPageClient`.
