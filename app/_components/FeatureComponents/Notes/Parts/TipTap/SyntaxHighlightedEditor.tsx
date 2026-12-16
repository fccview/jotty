"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Editor from "react-simple-code-editor";
import Prism from "prismjs";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-markdown";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import * as MarkdownUtils from "@/app/_utils/markdown-editor-utils";
import { usePrismTheme } from "@/app/_hooks/usePrismThemes";
import { useCharWidth } from "@/app/_hooks/useCharWidth";
import { EXTRA_HEADINGS, MARKDOWN_FORMATS } from "@/app/_consts/markdown-editor-config";
import { SHORTCUTS } from "@/app/_consts/shortcuts";
import { ShortcutId, ShortcutScope } from "@/app/_types/shortcuts";
import { useShortcutBindings } from "@/app/_hooks/useShortcutBindings";
import { isVacated, matchesCombo, parseCombo } from "@/app/_utils/shortcut-utils";
import { isImeComposing } from "@/app/_utils/keyboard-utils";

interface SyntaxHighlightedEditorProps {
  content: string;
  onChange: (value: string) => void;
  onFileDrop: (files: File[]) => void;
  showLineNumbers?: boolean;
  onLinkRequest?: (hasSelection: boolean) => void;
  onCodeBlockRequest?: (language?: string) => void;
  showVisualGuides?: boolean;
  visualGuideColumns?: number[];
}

interface CodeEditorHandle {
  session: { history: MarkdownUtils.MarkdownHistory };
}

const LINE_HEIGHT = 21;
const EDITOR_KEYS = ["Enter", "Tab", "Escape"];
const LIVE_SCOPES = [ShortcutScope.GLOBAL, ShortcutScope.NOTE, ShortcutScope.EDITOR];
const LIVE_IDS = Object.values(ShortcutId).filter((id) => LIVE_SCOPES.includes(SHORTCUTS[id].scope));
const TEXTAREA_IDS = [
  ...MARKDOWN_FORMATS.map(([id]) => id),
  ShortcutId.CODE_BLOCK,
  ShortcutId.LINK,
];
const WINDOW_IDS = LIVE_IDS.filter((id) => !TEXTAREA_IDS.includes(id));

export const SyntaxHighlightedEditor = ({
  content,
  onChange,
  onFileDrop,
  showLineNumbers = true,
  onLinkRequest,
  onCodeBlockRequest,
  showVisualGuides = false,
  visualGuideColumns = [],
}: SyntaxHighlightedEditorProps) => {
  const { user } = useAppMode();
  const { bindings, isMac } = useShortcutBindings();
  const editorRef = useRef<HTMLDivElement>(null);
  const codeEditorRef = useRef<CodeEditorHandle>(null);
  const charWidth = useCharWidth();
  const [editorWidth, setEditorWidth] = useState(0);

  usePrismTheme(user?.markdownTheme || "prism");

  useEffect(
    () => MarkdownUtils.bindMarkdownHistory(() => codeEditorRef.current?.session.history ?? null),
    []
  );

  useLayoutEffect(() => {
    MarkdownUtils.applyPendingCaret();
  }, [content]);

  useEffect(() => {
    const updateWidth = () => {
      const pre = editorRef.current?.querySelector("pre");
      if (pre) setEditorWidth(pre.clientWidth - 32);
    };
    updateWidth();
    const obs = new ResizeObserver(updateWidth);
    if (editorRef.current) obs.observe(editorRef.current);
    return () => obs.disconnect();
  }, []);

  const calcHeight = (line: string) => {
    if (!editorWidth || !line || !charWidth) return LINE_HEIGHT;
    return Math.max(1, Math.ceil((line.length * charWidth) / editorWidth)) * LINE_HEIGHT;
  };

  const applyEdit = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLDivElement>,
    newContent: string | null
  ) => {
    if (newContent === null) return;
    e.preventDefault();
    onChange(newContent);
  };

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLDivElement>
  ) => {
    if (isImeComposing(e)) {
      if (EDITOR_KEYS.includes(e.key)) e.preventDefault();
      return;
    }
    const isMod = e.metaKey || e.ctrlKey;
    const textarea = MarkdownUtils.getMarkdownTextarea();
    if (!textarea) return;
    const pressed = (combo: string) => {
      const parsed = parseCombo(combo);
      return parsed !== null && matchesCombo(e, parsed, isMac);
    };
    const pressedId = (id: ShortcutId) => pressed(bindings[id]);
    const isClaimed = (combo: string) => LIVE_IDS.some((id) => bindings[id] === combo);

    if (pressedId(ShortcutId.CODE_BLOCK)) {
      e.preventDefault();
      if (onCodeBlockRequest) {
        onCodeBlockRequest();
      } else {
        MarkdownUtils.runMarkdownEdit(
          (ta) => MarkdownUtils.insertCodeBlock(ta, ""),
          onChange
        );
      }
      return;
    }

    const format =
      MARKDOWN_FORMATS.find(([id]) => pressedId(id))?.[1] ??
      EXTRA_HEADINGS.find(([combo]) => !isClaimed(combo) && pressed(combo))?.[1];

    if (format) {
      e.preventDefault();
      MarkdownUtils.runMarkdownEdit(format, onChange);
      return;
    }

    if (pressedId(ShortcutId.LINK)) {
      e.preventDefault();
      onLinkRequest?.(textarea.selectionStart !== textarea.selectionEnd);
    } else if (WINDOW_IDS.some(pressedId) || isVacated(e, bindings, isMac)) {
      e.preventDefault();
    } else if (e.key === "Enter" && !isMod && !e.shiftKey && !e.altKey) {
      applyEdit(e, MarkdownUtils.handleListEnter(textarea));
    } else if (e.key === "Tab" && !isMod && !e.shiftKey && !e.altKey) {
      applyEdit(e, MarkdownUtils.indentListItem(textarea));
    }
  };

  const handleHighlight = (code: string) =>
    code && Prism.languages.markdown
      ? Prism.highlight(code, Prism.languages.markdown, "markdown")
      : code;

  const handlePaste = (e: React.ClipboardEvent) => {
    const textarea = MarkdownUtils.getMarkdownTextarea();
    if (!textarea) return;
    const pastedText = e.clipboardData.getData("text/plain");
    const newContent = MarkdownUtils.autolinkPastedContent(
      textarea,
      pastedText
    );
    if (newContent !== null) {
      e.preventDefault();
      onChange(newContent);
    }
  };

  return (
    <div
      className="flex flex-col flex-1 overflow-y-auto jotty-scrollable-content min-h-0"
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.files.length > 0)
          onFileDrop(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="flex flex-1 min-h-full" ref={editorRef}>
        {showLineNumbers && (
          <div className="markdown-line-numbers py-4 px-1 text-foreground text-right select-none hidden lg:block opacity-50">
            {content.split("\n").map((line, i) => (
              <div key={i} className="leading-[21px]" style={{ height: calcHeight(line) }}>
                {i + 1}
              </div>
            ))}
          </div>
        )}
        <div className="relative flex flex-1 flex-col">
          {showVisualGuides && charWidth > 0 && (
            <div className="absolute inset-0 pointer-events-none hidden lg:block" aria-hidden="true">
              {visualGuideColumns.map((column) => (
                <div
                  key={column}
                  className="absolute top-0 bottom-0 w-px bg-primary/30"
                  style={{ left: `${column * charWidth + 16}px` }}
                  title={`Column ${column}`}
                />
              ))}
            </div>
          )}
          <Editor
            ref={codeEditorRef}
            value={content}
            onValueChange={onChange}
            highlight={handleHighlight}
            padding={16}
            tabSize={4}
            insertSpaces={true}
            className={`${MarkdownUtils.MARKDOWN_EDITOR_CLASS} flex-1 jotty-scrollable-content`}
            style={{ minHeight: "400px" }}
            textareaId={MarkdownUtils.MARKDOWN_TEXTAREA_ID}
            textareaClassName="focus:outline-none bg-transparent"
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
          />
        </div>
      </div>
    </div>
  );
};
