export enum ShortcutId {
  OPEN_SEARCH = "openSearch",
  CREATE_ITEM = "createItem",
  CREATE_CATEGORY = "createCategory",
  OPEN_SETTINGS = "openSettings",
  CHECKLISTS_MODE = "checklistsMode",
  NOTES_MODE = "notesMode",
  OPEN_PROFILE = "openProfile",
  OPEN_ADMIN = "openAdmin",
  OPEN_HOWTO = "openHowto",
  SAVE_NOTE = "saveNote",
  TOGGLE_EDIT = "toggleEdit",
  MARKDOWN_MODE = "markdownMode",
  BOLD = "bold",
  ITALIC = "italic",
  UNDERLINE = "underline",
  STRIKE = "strike",
  INLINE_CODE = "inlineCode",
  LINK = "link",
  HEADING_1 = "heading1",
  HEADING_2 = "heading2",
  HEADING_3 = "heading3",
  BULLET_LIST = "bulletList",
  ORDERED_LIST = "orderedList",
  TASK_LIST = "taskList",
  BLOCKQUOTE = "blockquote",
  CODE_BLOCK = "codeBlock",
  INSERT_IMAGE = "insertImage",
  INSERT_FILE = "insertFile",
  INSERT_TABLE = "insertTable",
  HIGHLIGHT = "highlight",
  SUBSCRIPT = "subscript",
  SUPERSCRIPT = "superscript",
  ABBREVIATION = "abbreviation",
  COLLAPSIBLE = "collapsible",
  ADD_ROW_AFTER = "addRowAfter",
  ADD_ROW_BEFORE = "addRowBefore",
  ADD_COLUMN_AFTER = "addColumnAfter",
  DELETE_ROW = "deleteRow",
  DELETE_COLUMN = "deleteColumn",
}

export enum ShortcutScope {
  GLOBAL = "global",
  BROWSE = "browse",
  NOTE = "note",
  EDITOR = "editor",
  TABLE = "table",
}

export enum ShortcutModifier {
  MOD = "Mod",
  ALT = "Alt",
  SHIFT = "Shift",
}

export enum ShortcutRefusal {
  MALFORMED = "malformed",
  NO_MODIFIER = "noModifier",
  RESERVED = "reserved",
  TAKEN = "taken",
}

export type ShortcutOverrides = Partial<Record<ShortcutId, string>>;
export type ShortcutBindings = Record<ShortcutId, string>;

export interface ShortcutDefinition {
  scope: ShortcutScope;
  combo: string;
  labelKey: string;
}

export interface ShortcutGroup {
  titleKey: string;
  scopes: ShortcutScope[];
}

export interface ParsedCombo {
  code: string;
  mod: boolean;
  alt: boolean;
  shift: boolean;
}

export interface KeyPress {
  code: string;
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState?: (key: "AltGraph") => boolean;
}

export interface ComboVerdict {
  reason: ShortcutRefusal;
  takenBy?: ShortcutId;
}
