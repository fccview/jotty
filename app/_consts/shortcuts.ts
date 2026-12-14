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

interface ShortcutDefinition {
  scope: ShortcutScope;
  combo: string;
  labelKey: string;
}

export const COMBO_SEPARATOR = "+";
export const ESCAPE_CODE = "Escape";

export const KEY_CODE_PATTERN =
  /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|Enter|Backspace|Delete|Space|Home|End|PageUp|PageDown|Insert|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|Numpad[0-9])$/;

export const RESERVED_COMBOS: ReadonlyArray<string> = [
  "Mod+KeyN",
  "Mod+KeyT",
  "Mod+KeyW",
  "Mod+KeyQ",
  "Mod+Shift+KeyN",
  "Mod+Shift+KeyT",
  "Mod+Shift+KeyW",
];

export const SCOPE_OVERLAPS: Record<ShortcutScope, ShortcutScope[]> = {
  [ShortcutScope.GLOBAL]: Object.values(ShortcutScope),
  [ShortcutScope.BROWSE]: [ShortcutScope.GLOBAL, ShortcutScope.BROWSE, ShortcutScope.NOTE],
  [ShortcutScope.NOTE]: Object.values(ShortcutScope),
  [ShortcutScope.EDITOR]: [
    ShortcutScope.GLOBAL,
    ShortcutScope.NOTE,
    ShortcutScope.EDITOR,
    ShortcutScope.TABLE,
  ],
  [ShortcutScope.TABLE]: [
    ShortcutScope.GLOBAL,
    ShortcutScope.NOTE,
    ShortcutScope.EDITOR,
    ShortcutScope.TABLE,
  ],
};

const action = (id: ShortcutId) => `shortcuts.actions.${id}`;

export const SHORTCUTS: Record<ShortcutId, ShortcutDefinition> = {
  [ShortcutId.OPEN_SEARCH]: { scope: ShortcutScope.GLOBAL, combo: "Mod+KeyK", labelKey: action(ShortcutId.OPEN_SEARCH) },
  [ShortcutId.CREATE_ITEM]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+KeyN", labelKey: action(ShortcutId.CREATE_ITEM) },
  [ShortcutId.CREATE_CATEGORY]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+KeyC", labelKey: action(ShortcutId.CREATE_CATEGORY) },
  [ShortcutId.OPEN_SETTINGS]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+KeyS", labelKey: action(ShortcutId.OPEN_SETTINGS) },
  [ShortcutId.CHECKLISTS_MODE]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+ArrowLeft", labelKey: action(ShortcutId.CHECKLISTS_MODE) },
  [ShortcutId.NOTES_MODE]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+ArrowRight", labelKey: action(ShortcutId.NOTES_MODE) },
  [ShortcutId.OPEN_PROFILE]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+KeyP", labelKey: action(ShortcutId.OPEN_PROFILE) },
  [ShortcutId.OPEN_ADMIN]: { scope: ShortcutScope.GLOBAL, combo: "Mod+Alt+Shift+KeyA", labelKey: action(ShortcutId.OPEN_ADMIN) },
  [ShortcutId.OPEN_HOWTO]: { scope: ShortcutScope.BROWSE, combo: "Mod+Shift+KeyH", labelKey: action(ShortcutId.OPEN_HOWTO) },
  [ShortcutId.SAVE_NOTE]: { scope: ShortcutScope.NOTE, combo: "Mod+Shift+KeyS", labelKey: action(ShortcutId.SAVE_NOTE) },
  [ShortcutId.TOGGLE_EDIT]: { scope: ShortcutScope.NOTE, combo: "Mod+Shift+KeyE", labelKey: action(ShortcutId.TOGGLE_EDIT) },
  [ShortcutId.MARKDOWN_MODE]: { scope: ShortcutScope.NOTE, combo: "Mod+Alt+Shift+KeyM", labelKey: action(ShortcutId.MARKDOWN_MODE) },
  [ShortcutId.BOLD]: { scope: ShortcutScope.EDITOR, combo: "Mod+KeyB", labelKey: "editor.bold" },
  [ShortcutId.ITALIC]: { scope: ShortcutScope.EDITOR, combo: "Mod+KeyI", labelKey: "editor.italic" },
  [ShortcutId.UNDERLINE]: { scope: ShortcutScope.EDITOR, combo: "Mod+KeyU", labelKey: "editor.underline" },
  [ShortcutId.STRIKE]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyX", labelKey: "editor.strikethrough" },
  [ShortcutId.INLINE_CODE]: { scope: ShortcutScope.EDITOR, combo: "Mod+KeyE", labelKey: "editor.inlineCode" },
  [ShortcutId.LINK]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyK", labelKey: "editor.link" },
  [ShortcutId.HEADING_1]: { scope: ShortcutScope.EDITOR, combo: "Mod+Alt+Digit1", labelKey: "editor.heading1" },
  [ShortcutId.HEADING_2]: { scope: ShortcutScope.EDITOR, combo: "Mod+Alt+Digit2", labelKey: "editor.heading2" },
  [ShortcutId.HEADING_3]: { scope: ShortcutScope.EDITOR, combo: "Mod+Alt+Digit3", labelKey: "editor.heading3" },
  [ShortcutId.BULLET_LIST]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+Digit8", labelKey: "editor.bulletList" },
  [ShortcutId.ORDERED_LIST]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+Digit7", labelKey: "editor.orderedList" },
  [ShortcutId.TASK_LIST]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+Digit9", labelKey: "editor.taskList" },
  [ShortcutId.BLOCKQUOTE]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyB", labelKey: "editor.blockquote" },
  [ShortcutId.CODE_BLOCK]: { scope: ShortcutScope.EDITOR, combo: "Mod+Alt+KeyC", labelKey: "editor.codeBlock" },
  [ShortcutId.INSERT_IMAGE]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyI", labelKey: "editor.image" },
  [ShortcutId.INSERT_FILE]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyF", labelKey: "editor.file" },
  [ShortcutId.INSERT_TABLE]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyT", labelKey: "editor.table" },
  [ShortcutId.HIGHLIGHT]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyH", labelKey: "editor.highlight" },
  [ShortcutId.SUBSCRIPT]: { scope: ShortcutScope.EDITOR, combo: "Mod+Comma", labelKey: "editor.subscript" },
  [ShortcutId.SUPERSCRIPT]: { scope: ShortcutScope.EDITOR, combo: "Mod+Period", labelKey: "editor.superscript" },
  [ShortcutId.ABBREVIATION]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyA", labelKey: "editor.abbreviation" },
  [ShortcutId.COLLAPSIBLE]: { scope: ShortcutScope.EDITOR, combo: "Mod+Shift+KeyD", labelKey: "editor.collapsible" },
  [ShortcutId.ADD_ROW_AFTER]: { scope: ShortcutScope.TABLE, combo: "Mod+KeyR", labelKey: "editor.addRowAfter" },
  [ShortcutId.ADD_ROW_BEFORE]: { scope: ShortcutScope.TABLE, combo: "Mod+Shift+KeyR", labelKey: "editor.addRowBefore" },
  [ShortcutId.ADD_COLUMN_AFTER]: { scope: ShortcutScope.TABLE, combo: "Mod+Shift+KeyC", labelKey: "editor.addColumnAfter" },
  [ShortcutId.DELETE_ROW]: { scope: ShortcutScope.TABLE, combo: "Mod+Backspace", labelKey: "editor.deleteRow" },
  [ShortcutId.DELETE_COLUMN]: { scope: ShortcutScope.TABLE, combo: "Mod+Shift+Backspace", labelKey: "editor.deleteColumn" },
};

export const SHORTCUT_GROUPS: { titleKey: string; scopes: ShortcutScope[] }[] = [
  { titleKey: "shortcuts.groups.global", scopes: [ShortcutScope.GLOBAL, ShortcutScope.BROWSE] },
  { titleKey: "shortcuts.groups.note", scopes: [ShortcutScope.NOTE] },
  { titleKey: "shortcuts.groups.editor", scopes: [ShortcutScope.EDITOR] },
  { titleKey: "shortcuts.groups.table", scopes: [ShortcutScope.TABLE] },
];
