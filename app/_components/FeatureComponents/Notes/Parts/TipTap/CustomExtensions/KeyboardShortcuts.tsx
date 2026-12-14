import { Editor, Extension, KeyboardShortcutCommand } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import {
  SHORTCUTS,
  ShortcutBindings,
  ShortcutId,
  ShortcutScope,
} from "@/app/_consts/shortcuts";
import {
  isMacPlatform,
  matchesCombo,
  parseCombo,
  resolveBindings,
} from "@/app/_utils/shortcut-utils";

export interface KeyboardShortcutsOptions {
  onLinkRequest?: (hasSelection: boolean) => void;
  bindingsOf?: () => ShortcutBindings;
}

type EditorCommands = Partial<Record<ShortcutId, () => boolean>>;

const SHORTCUTS_PLUGIN = new PluginKey("jottyShortcuts");
const SHORTCUTS_PRIORITY = 1000;
const DEFAULT_BINDINGS = resolveBindings();

const inTable = (editor: Editor, run: () => boolean) =>
  editor.isActive("table") ? run() : false;

const commandsOf = (
  editor: Editor,
  requestLink: () => boolean,
): EditorCommands => {
  const chain = () => editor.chain().focus();

  return {
    [ShortcutId.BOLD]: () => chain().toggleBold().run(),
    [ShortcutId.ITALIC]: () => chain().toggleItalic().run(),
    [ShortcutId.UNDERLINE]: () => chain().toggleUnderline().run(),
    [ShortcutId.STRIKE]: () => chain().toggleStrike().run(),
    [ShortcutId.INLINE_CODE]: () => chain().toggleCode().run(),
    [ShortcutId.LINK]: requestLink,
    [ShortcutId.HEADING_1]: () => chain().toggleHeading({ level: 1 }).run(),
    [ShortcutId.HEADING_2]: () => chain().toggleHeading({ level: 2 }).run(),
    [ShortcutId.HEADING_3]: () => chain().toggleHeading({ level: 3 }).run(),
    [ShortcutId.BULLET_LIST]: () => chain().toggleBulletList().run(),
    [ShortcutId.ORDERED_LIST]: () => chain().toggleOrderedList().run(),
    [ShortcutId.TASK_LIST]: () => chain().toggleTaskList().run(),
    [ShortcutId.BLOCKQUOTE]: () => chain().toggleBlockquote().run(),
    [ShortcutId.CODE_BLOCK]: () => chain().toggleCodeBlock().run(),
    [ShortcutId.ADD_ROW_AFTER]: () => inTable(editor, () => chain().addRowAfter().run()),
    [ShortcutId.ADD_ROW_BEFORE]: () => inTable(editor, () => chain().addRowBefore().run()),
    [ShortcutId.ADD_COLUMN_AFTER]: () => inTable(editor, () => chain().addColumnAfter().run()),
    [ShortcutId.DELETE_ROW]: () => inTable(editor, () => chain().deleteRow().run()),
    [ShortcutId.DELETE_COLUMN]: () => inTable(editor, () => chain().deleteColumn().run()),
  };
};

const QUIETED_SCOPES = [ShortcutScope.EDITOR, ShortcutScope.NOTE];

const pressedIn = (event: KeyboardEvent, bindings: ShortcutBindings, isMac: boolean) =>
  (id: ShortcutId) => {
    const combo = parseCombo(bindings[id]);
    return combo !== null && matchesCombo(event, combo, isMac);
  };

const isVacated = (event: KeyboardEvent, bindings: ShortcutBindings, isMac: boolean) =>
  Object.values(ShortcutId).some((id) => {
    const original = parseCombo(SHORTCUTS[id].combo);
    return (
      QUIETED_SCOPES.includes(SHORTCUTS[id].scope) &&
      bindings[id] !== SHORTCUTS[id].combo &&
      original !== null &&
      matchesCombo(event, original, isMac)
    );
  });

export const BoundShortcuts = Extension.create<KeyboardShortcutsOptions>({
  name: "boundShortcuts",
  priority: SHORTCUTS_PRIORITY,

  addOptions() {
    return {
      onLinkRequest: undefined,
      bindingsOf: undefined,
    };
  },

  addProseMirrorPlugins() {
    const requestLink = () => {
      if (this.options.onLinkRequest) {
        const { from, to } = this.editor.state.selection;
        this.options.onLinkRequest(from !== to);
      } else {
        const url = window.prompt("URL");
        if (url) {
          this.editor.chain().focus().setLink({ href: url }).run();
        }
      }
      return true;
    };
    const commands = commandsOf(this.editor, requestLink);
    const commandIds = Object.keys(commands) as ShortcutId[];
    const windowIds = Object.values(ShortcutId).filter(
      (id) => SHORTCUTS[id].scope !== ShortcutScope.BROWSE && !commandIds.includes(id),
    );

    return [
      new Plugin({
        key: SHORTCUTS_PLUGIN,
        props: {
          handleKeyDown: (_view, event) => {
            const bindings = this.options.bindingsOf?.() ?? DEFAULT_BINDINGS;
            const isMac = isMacPlatform();
            const pressed = pressedIn(event, bindings, isMac);
            const hit = commandIds.find(pressed);

            if (hit) return commands[hit]?.() ?? false;
            if (windowIds.some(pressed)) return true;
            return isVacated(event, bindings, isMac);
          },
        },
      }),
    ];
  },
});

export const KeyboardShortcuts = Extension.create({
  name: "keyboardShortcuts",

  addKeyboardShortcuts(): Record<string, KeyboardShortcutCommand> {
    return {
      Tab: () => {
        if (this.editor.isActive("table")) {
          return this.editor.chain().focus().goToNextCell().run();
        }
        if (this.editor.isActive("orderedList") || this.editor.isActive("bulletList")) {
          this.editor.chain().focus().sinkListItem("listItem").run();
          return true;
        }
        return false;
      },
      "Shift-Tab": () => {
        if (this.editor.isActive("table")) {
          return this.editor.chain().focus().goToPreviousCell().run();
        }
        if (this.editor.isActive("orderedList") || this.editor.isActive("bulletList")) {
          const { $anchor } = this.editor.state.selection;
          const isNested = $anchor.node($anchor.depth - 3)?.type.name === "listItem";
          if (isNested) {
            return this.editor.chain().focus().liftListItem("listItem").run();
          }
          return true;
        }
        return false;
      },
    };
  },
});
