import * as MarkdownUtils from "@/app/_utils/markdown-editor-utils";
import { ShortcutId } from "@/app/_consts/shortcuts";

type FormatFunction = (ta: HTMLTextAreaElement) => string;

export const MARKDOWN_FORMATS: [ShortcutId, FormatFunction][] = [
  [ShortcutId.BOLD, MarkdownUtils.insertBold],
  [ShortcutId.ITALIC, MarkdownUtils.insertItalic],
  [ShortcutId.UNDERLINE, MarkdownUtils.insertUnderline],
  [ShortcutId.INLINE_CODE, MarkdownUtils.insertInlineCode],
  [ShortcutId.STRIKE, MarkdownUtils.insertStrikethrough],
  [ShortcutId.BLOCKQUOTE, MarkdownUtils.insertBlockquote],
  [ShortcutId.ORDERED_LIST, MarkdownUtils.insertOrderedList],
  [ShortcutId.BULLET_LIST, MarkdownUtils.insertBulletList],
  [ShortcutId.TASK_LIST, MarkdownUtils.insertTaskList],
  [ShortcutId.HIGHLIGHT, MarkdownUtils.insertHighlight],
  [ShortcutId.HEADING_1, (ta) => MarkdownUtils.insertHeading(ta, 1)],
  [ShortcutId.HEADING_2, (ta) => MarkdownUtils.insertHeading(ta, 2)],
  [ShortcutId.HEADING_3, (ta) => MarkdownUtils.insertHeading(ta, 3)],
];

const EXTRA_HEADING_LEVELS = [4, 5, 6];

export const EXTRA_HEADINGS: [string, FormatFunction][] = EXTRA_HEADING_LEVELS.map(
  (level) => [`Mod+Alt+Digit${level}`, (ta) => MarkdownUtils.insertHeading(ta, level)],
);
