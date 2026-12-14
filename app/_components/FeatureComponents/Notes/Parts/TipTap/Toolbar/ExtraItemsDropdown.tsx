"use client";

import { Editor } from "@tiptap/react";
import {
  Image02Icon,
  Attachment01Icon,
  LayoutTable01Icon,
  PenTool01Icon,
  TextSubscriptIcon,
  TextSuperscriptIcon,
  LetterSpacingIcon,
  SquareArrowDown02Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  MoreHorizontalIcon,
} from "hugeicons-react";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { ToolbarDropdown } from "./ToolbarDropdown";
import { OverflowTool } from "./toolbarTools";
import { cn } from "@/app/_utils/global-utils";
import { useShortcuts } from "@/app/_hooks/useShortcuts";
import { useShortcutBindings } from "@/app/_hooks/useShortcutBindings";
import { ShortcutId } from "@/app/_consts/shortcuts";
import { MouseEvent, useCallback, useMemo, useState } from "react";
import { useTranslations } from 'next-intl';
import { PromptModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/PromptModal";
import * as MarkdownUtils from "@/app/_utils/markdown-editor-utils";

interface ExtraItemsDropdownProps {
  editor: Editor;
  isMarkdownMode?: boolean;
  onMarkdownChange?: (content: string) => void;
  onFileModalOpen: () => void;
  onTableModalOpen: () => void;
  onImageSizeModalOpen: (url: string) => void;
  overflowTools?: OverflowTool[];
}

const menuRow =
  "w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-accent text-md lg:text-sm";

export const ExtraItemsDropdown = ({
  editor,
  isMarkdownMode = false,
  onMarkdownChange,
  onFileModalOpen,
  onTableModalOpen,
  onImageSizeModalOpen,
  overflowTools = [],
}: ExtraItemsDropdownProps) => {
  const t = useTranslations();
  const { labelOf } = useShortcutBindings();
  const [showImageModal, setShowImageModal] = useState(false);
  const [showAbbreviationModal, setShowAbbreviationModal] = useState(false);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const submenuTool = overflowTools.find((tool) => tool.key === openSubmenu);
  const hiddenCount = overflowTools.length;

  const resetSubmenu = useCallback((isOpen: boolean) => {
    if (!isOpen) setOpenSubmenu(null);
  }, []);

  const pickOverflowTool = (tool: OverflowTool, e: MouseEvent) => {
    if (!tool.menu) {
      tool.onSelect?.();
      return;
    }
    e.stopPropagation();
    setOpenSubmenu(tool.key);
  };

  const handleMarkdownInsert = (fn: (textarea: HTMLTextAreaElement) => string) =>
    MarkdownUtils.runMarkdownEdit(fn, onMarkdownChange);

  const addImage = () => {
    setShowImageModal(true);
  };

  const confirmAddImage = (url: string) => {
    if (url) onImageSizeModalOpen(url);
  };

  const toggleAbbreviation = () => {
    if (isMarkdownMode) {
      setShowAbbreviationModal(true);
    } else {
      const chain = editor.chain().focus();

      if (editor.isActive("abbreviation")) {
        chain.unsetMark("abbreviation").run();
        return;
      }

      setShowAbbreviationModal(true);
    }
  };

  const confirmAbbreviation = (title: string) => {
    if (title) {
      if (isMarkdownMode) {
        handleMarkdownInsert((textarea) => MarkdownUtils.insertAbbreviation(textarea, title));
      } else {
        editor.chain().focus().setMark("abbreviation", { title }).run();
      }
    }
  };

  const toggleDetails = () => {
    if (isMarkdownMode) {
      handleMarkdownInsert((textarea) => MarkdownUtils.insertDetails(textarea, "Details"));
    } else {
      const { from, to, empty } = editor.state.selection;
      const selectedText = editor.state.doc.textBetween(from, to, " ");

      editor
        .chain()
        .focus()
        .toggleWrap("details", { summary: !empty ? selectedText : undefined })
        .run();
    }
  };

  const items = useMemo(
    () => [
      {
        icon: <Image02Icon className="h-4 w-4" />,
        label: t("editor.image"),
        command: addImage,
        shortcutId: ShortcutId.INSERT_IMAGE,
      },
      {
        icon: <Attachment01Icon className="h-4 w-4" />,
        label: t("editor.file"),
        command: onFileModalOpen,
        shortcutId: ShortcutId.INSERT_FILE,
      },
      {
        icon: <LayoutTable01Icon className="h-4 w-4" />,
        label: t("editor.table"),
        command: onTableModalOpen,
        shortcutId: ShortcutId.INSERT_TABLE,
      },
      {
        icon: <PenTool01Icon className="h-4 w-4" />,
        label: t("editor.highlight"),
        command: () => {
          if (isMarkdownMode) {
            handleMarkdownInsert(MarkdownUtils.insertHighlight);
          } else {
            editor.chain().focus().toggleHighlight().run();
          }
        },
        isActive: editor && editor.isActive("highlight"),
        shortcutId: ShortcutId.HIGHLIGHT,
        textareaOwnsKey: true,
      },
      {
        icon: <TextSubscriptIcon className="h-4 w-4" />,
        label: t("editor.subscript"),
        command: () => {
          if (isMarkdownMode) {
            handleMarkdownInsert(MarkdownUtils.insertSubscript);
          } else {
            editor.chain().focus().toggleMark("subscript").run();
          }
        },
        isActive: editor && editor.isActive("subscript"),
        shortcutId: ShortcutId.SUBSCRIPT,
      },
      {
        icon: <TextSuperscriptIcon className="h-4 w-4" />,
        label: t("editor.superscript"),
        command: () => {
          if (isMarkdownMode) {
            handleMarkdownInsert(MarkdownUtils.insertSuperscript);
          } else {
            editor.chain().focus().toggleMark("superscript").run();
          }
        },
        isActive: editor && editor.isActive("superscript"),
        shortcutId: ShortcutId.SUPERSCRIPT,
      },
      {
        icon: <LetterSpacingIcon className="h-4 w-4" />,
        label: t("editor.abbreviation"),
        command: toggleAbbreviation,
        isActive: editor && editor.isActive("abbreviation"),
        shortcutId: ShortcutId.ABBREVIATION,
      },
      {
        icon: <SquareArrowDown02Icon className="h-4 w-4" />,
        label: t("editor.collapsible"),
        command: toggleDetails,
        isActive: editor && editor.isActive("details"),
        shortcutId: ShortcutId.COLLAPSIBLE,
      },
    ],
    [editor, isMarkdownMode, onMarkdownChange, onFileModalOpen, onTableModalOpen, t, toggleAbbreviation, toggleDetails]
  );

  const shortcuts = useMemo(
    () =>
      items
        .filter((item) => !(isMarkdownMode && item.textareaOwnsKey))
        .map((item) => ({
          id: item.shortcutId,
          handler: item.command,
        })),
    [items, isMarkdownMode]
  );

  useShortcuts(shortcuts);

  const trigger = (
    <Button
      variant="ghost"
      size="sm"
      onMouseDown={(e) => e.preventDefault()}
      className="relative flex items-center gap-1"
      title={hiddenCount ? t("editor.moreToolsCount", { count: hiddenCount }) : t("editor.moreTools")}
      aria-label={hiddenCount ? t("editor.moreToolsCount", { count: hiddenCount }) : t("editor.moreTools")}
    >
      <MoreHorizontalIcon className="h-4 w-4" />
      <ArrowDown01Icon className="h-3 w-3" />
      {hiddenCount > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[1rem] h-4 px-1 rounded-jotty bg-primary text-primary-foreground text-[10px] font-bold leading-4">
          {hiddenCount}
        </span>
      )}
    </Button>
  );

  return (
    <>
      <ToolbarDropdown trigger={trigger} direction="right" onOpenChange={resetSubmenu}>
        {submenuTool ? (
          <>
            <button
              className={cn(menuRow, "border-b border-border font-medium")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setOpenSubmenu(null);
              }}
            >
              <ArrowLeft01Icon className="h-4 w-4" />
              <span>{submenuTool.label}</span>
            </button>
            <div className="flex flex-1 min-h-0 flex-col overflow-y-auto">{submenuTool.menu}</div>
          </>
        ) : (
          <div className="flex flex-col py-1 overflow-y-auto">
            {overflowTools.map((tool) => (
              <button
                key={tool.key}
                className={cn(menuRow, tool.isActive && "bg-accent")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => pickOverflowTool(tool, e)}
              >
                {tool.icon}
                <span className="flex-1">{tool.label}</span>
                {tool.menu && <ArrowRight01Icon className="h-3 w-3 text-muted-foreground" />}
              </button>
            ))}
            {hiddenCount > 0 && <div className="my-1 border-t border-border" />}
            {items.map((item, index) => (
              <button
                key={index}
                className={cn(menuRow, "justify-between gap-4", item.isActive && "bg-accent")}
                onClick={item.command}
              >
                <div className="flex items-center gap-2">
                  {item.icon}
                  <span>{item.label}</span>
                </div>
                <span className="text-md lg:text-xs text-muted-foreground">
                  {labelOf(item.shortcutId)}
                </span>
              </button>
            ))}
          </div>
        )}
      </ToolbarDropdown>

      <PromptModal
        isOpen={showImageModal}
        onClose={() => setShowImageModal(false)}
        onConfirm={confirmAddImage}
        title={t("editor.addImage")}
        message={t("editor.enterImageURL")}
        placeholder="https://example.com/image.jpg"
        confirmText={t("common.confirm")}
      />

      <PromptModal
        isOpen={showAbbreviationModal}
        onClose={() => setShowAbbreviationModal(false)}
        onConfirm={confirmAbbreviation}
        title="Abbreviation"
        message="Enter abbreviation title (e.g., HyperText Markup Language)"
        placeholder="HyperText Markup Language"
        confirmText={t("common.confirm")}
      />
    </>
  );
};
