// @vitest-environment happy-dom
import { vi } from "vitest";

vi.unmock("unified");
vi.unmock("unist-util-visit");
vi.unmock("js-beautify");
vi.unmock("@/app/_utils/markdown-utils");

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { createEditorExtensions } from "@/app/_components/FeatureComponents/Notes/Parts/TipTap/EditorUtils/editorConfig";
import { loadMarkdown } from "@/app/_utils/markdown/session";
import { htmlToNodes } from "@/app/_utils/markdown/editor-bridge";
import { ShortcutId, type ShortcutOverrides } from "@/app/_types/shortcuts";
import { isMacPlatform, parseCombo, resolveBindings } from "@/app/_utils/shortcut-utils";
import { caretAfter, selectText } from "./cursor";

const SPARE_COMBO = "Mod+Alt+Shift+KeyJ";
const PROSE = "plain words here";
const TABLE = "|a|b|\n|---|---|\n|1|2|";

let overrides: ShortcutOverrides = {};
const linkRequests: boolean[] = [];

const shortcutEditor = new Editor({
  extensions: createEditorExtensions({
    onImageClick: () => {},
    onTableSelect: () => {},
    onLinkRequest: (hasSelection) => linkRequests.push(hasSelection),
    bindingsOf: () => resolveBindings(overrides),
  }),
});

afterAll(() => shortcutEditor.destroy());

const open = (markdown: string) => {
  const loaded = loadMarkdown(markdown, htmlToNodes(shortcutEditor.schema));
  shortcutEditor.commands.setContent(loaded.doc, { emitUpdate: false });
};

const press = (combo: string) => {
  const parsed = parseCombo(combo)!;
  const isMac = isMacPlatform();
  const letter = parsed.code.startsWith("Key") ? parsed.code.slice(3).toLowerCase() : "";
  const event = new KeyboardEvent("keydown", {
    code: parsed.code,
    key: letter || parsed.code,
    metaKey: isMac && parsed.mod,
    ctrlKey: !isMac && parsed.mod,
    altKey: parsed.alt,
    shiftKey: parsed.shift,
    bubbles: true,
    cancelable: true,
  });
  shortcutEditor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
};

const tableSize = () => {
  let size = { rows: 0, columns: 0 };
  shortcutEditor.state.doc.descendants((node) => {
    if (node.type.name !== "table") return true;
    size = { rows: node.childCount, columns: node.firstChild?.childCount ?? 0 };
    return false;
  });
  return size;
};

interface Case {
  id: ShortcutId;
  doc: string;
  place: () => void;
  ran: () => boolean;
}

const onWord = () => selectText(shortcutEditor, "words");
const inCell = () => caretAfter(shortcutEditor, "1");
const isOn = (name: string, attrs?: Record<string, unknown>) => () =>
  shortcutEditor.isActive(name, attrs);
const linkAsked = () => linkRequests.length > 0;

const CASES: Case[] = [
  { id: ShortcutId.BOLD, doc: PROSE, place: onWord, ran: isOn("bold") },
  { id: ShortcutId.ITALIC, doc: PROSE, place: onWord, ran: isOn("italic") },
  { id: ShortcutId.UNDERLINE, doc: PROSE, place: onWord, ran: isOn("underline") },
  { id: ShortcutId.STRIKE, doc: PROSE, place: onWord, ran: isOn("strike") },
  { id: ShortcutId.INLINE_CODE, doc: PROSE, place: onWord, ran: isOn("code") },
  { id: ShortcutId.LINK, doc: PROSE, place: onWord, ran: linkAsked },
  { id: ShortcutId.HEADING_1, doc: PROSE, place: onWord, ran: isOn("heading", { level: 1 }) },
  { id: ShortcutId.HEADING_2, doc: PROSE, place: onWord, ran: isOn("heading", { level: 2 }) },
  { id: ShortcutId.HEADING_3, doc: PROSE, place: onWord, ran: isOn("heading", { level: 3 }) },
  { id: ShortcutId.BULLET_LIST, doc: PROSE, place: onWord, ran: isOn("bulletList") },
  { id: ShortcutId.ORDERED_LIST, doc: PROSE, place: onWord, ran: isOn("orderedList") },
  { id: ShortcutId.TASK_LIST, doc: PROSE, place: onWord, ran: isOn("taskList") },
  { id: ShortcutId.BLOCKQUOTE, doc: PROSE, place: onWord, ran: isOn("blockquote") },
  { id: ShortcutId.CODE_BLOCK, doc: PROSE, place: onWord, ran: isOn("codeBlock") },
  { id: ShortcutId.ADD_ROW_AFTER, doc: TABLE, place: inCell, ran: () => tableSize().rows === 3 },
  { id: ShortcutId.ADD_ROW_BEFORE, doc: TABLE, place: inCell, ran: () => tableSize().rows === 3 },
  { id: ShortcutId.ADD_COLUMN_AFTER, doc: TABLE, place: inCell, ran: () => tableSize().columns === 3 },
  { id: ShortcutId.DELETE_ROW, doc: TABLE, place: inCell, ran: () => tableSize().rows === 1 },
  { id: ShortcutId.DELETE_COLUMN, doc: TABLE, place: inCell, ran: () => tableSize().columns === 1 },
];

const ready = ({ doc, place }: Case) => {
  open(doc);
  place();
};

beforeEach(() => {
  overrides = {};
  linkRequests.length = 0;
});

describe("every editor shortcut", () => {
  it.each(CASES)("runs $id on its default keys", (testCase) => {
    ready(testCase);
    expect(testCase.ran()).toBe(false);
    expect(press(resolveBindings()[testCase.id])).toBe(true);
    expect(testCase.ran()).toBe(true);
  });

  it.each(CASES)("runs $id on the keys the user picked", (testCase) => {
    overrides = { [testCase.id]: SPARE_COMBO };
    ready(testCase);
    expect(press(SPARE_COMBO)).toBe(true);
    expect(testCase.ran()).toBe(true);
  });

  it.each(CASES)("stops running $id on its old keys once moved", (testCase) => {
    overrides = { [testCase.id]: SPARE_COMBO };
    ready(testCase);
    press(resolveBindings()[testCase.id]);
    expect(testCase.ran()).toBe(false);
  });

  it("leaves table shortcuts alone outside a table", () => {
    open(PROSE);
    onWord();
    expect(press(resolveBindings()[ShortcutId.ADD_ROW_AFTER])).toBe(false);
  });

  it("keeps a moved default quiet when a table shortcut outside a table takes its keys", () => {
    overrides = { [ShortcutId.BOLD]: SPARE_COMBO, [ShortcutId.ADD_ROW_AFTER]: "Mod+KeyB" };
    open(PROSE);
    onWord();
    expect(press("Mod+KeyB")).toBe(true);
    expect(shortcutEditor.isActive("bold")).toBe(false);
  });
});

describe("keys the page owns", () => {
  it("saves on Ctrl+Enter without the editor adding a line break", () => {
    overrides = { [ShortcutId.SAVE_NOTE]: "Mod+Enter" };
    open(PROSE);
    onWord();
    const before = shortcutEditor.getJSON();
    expect(press("Mod+Enter")).toBe(true);
    expect(shortcutEditor.getJSON()).toEqual(before);
  });

  it("no longer strikes through text on the default save keys", () => {
    open(PROSE);
    onWord();
    press(resolveBindings()[ShortcutId.SAVE_NOTE]);
    expect(shortcutEditor.isActive("strike")).toBe(false);
  });
});
