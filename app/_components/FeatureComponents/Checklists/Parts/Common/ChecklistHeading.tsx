"use client";

import { useState, useRef, useEffect } from "react";
import {
  Add01Icon,
  TaskAdd01Icon,
  RefreshIcon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  PlusSignIcon,
} from "hugeicons-react";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { RecurrenceRule, Checklist, Item } from "@/app/_types";
import { handleScroll, isMobileDevice } from "@/app/_utils/global-utils";
import { AddItemWithRecurrenceModal } from "@/app/_components/GlobalComponents/Modals/ChecklistModals/AddItemWithRecurrenceModal";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { useQuickValue } from "@/app/_hooks/settings/useQuickSetting";
import { QuickSettingId } from "@/app/_consts/quick-settings";
import { CompletedSuggestionsDropdown } from "@/app/_components/FeatureComponents/Checklists/Parts/Common/CompletedSuggestionsDropdown";
import { TaskStatus } from "@/app/_types/enums";
import { TAG_AT_END } from "@/app/_utils/markdown/parse/tags";
import { useTranslations } from "next-intl";
import { TagMentionsList } from "@/app/_components/FeatureComponents/Notes/Parts/TipTap/CustomExtensions/TagMentionsList";
import { useItemLinkSuggestions } from "@/app/_hooks/useItemLinkSuggestions";
import { ItemLinkPopup } from "./ItemLinkPopup";
import {
  ArrowLeftIcon,
  ArrowRight01FreeIcons,
} from "@hugeicons/core-free-icons";
import { isImeComposing } from "@/app/_utils/keyboard-utils";

interface ChecklistHeadingProps {
  checklist?: Checklist;
  onSubmit: (text: string, recurrence?: RecurrenceRule) => void;
  onToggleCompletedItem?: (itemId: string, completed: boolean) => void;
  onBulkSubmit?: () => void;
  isLoading?: boolean;
  autoFocus?: boolean;
  focusKey?: number;
  placeholder?: string;
  submitButtonText?: string;
}

export const ChecklistHeading = ({
  checklist,
  onSubmit,
  onToggleCompletedItem,
  onBulkSubmit,
  isLoading = false,
  autoFocus = false,
  focusKey = 0,
  placeholder = "Add new item...",
  submitButtonText = "Add Item",
}: ChecklistHeadingProps) => {
  const t = useTranslations();
  const [newItemText, setNewItemText] = useState("");
  const [showRecurrenceModal, setShowRecurrenceModal] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showTagSuggestions, setShowTagSuggestions] = useState(false);
  const [tagPopupPos, setTagPopupPos] = useState({ top: 0, left: 0 });
  const [inputToggled, setInputToggled] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const tagSuggestionsWrapperRef = useRef<HTMLDivElement>(null);
  const tagMentionsRef = useRef<{ onKeyDown: (event: KeyboardEvent) => boolean; focusSearch: () => void }>(null);
  const { user, tagsIndex, tagsEnabled } = useAppMode();
  const linkSuggestions = useItemLinkSuggestions(newItemText, setNewItemText, inputRef);
  const showCompletedSuggestions = useQuickValue(QuickSettingId.COMPLETED_SUGGESTIONS);

  const shouldShowSuggestions = showCompletedSuggestions && checklist;

  const getAllCompletedItems = (items: Item[]): Item[] => {
    if (!shouldShowSuggestions) return [];

    const completedItems: Item[] = [];

    const collectCompleted = (itemList: Item[]) => {
      for (const item of itemList) {
        if (item.completed || item.status === TaskStatus.COMPLETED) {
          completedItems.push(item);
        }
        if (item.children && item.children.length > 0) {
          collectCompleted(item.children);
        }
      }
    };

    if (items) {
      collectCompleted(items);
    }

    return completedItems;
  };

  const completedItems = getAllCompletedItems(checklist?.items || []);

  const filteredSuggestions = completedItems.filter((item) =>
    item.text.toLowerCase().includes(newItemText.toLowerCase().trim())
  );

  const getHashtagQuery = (text: string): string | null => {
    const full = text.match(TAG_AT_END);
    if (full) return full[1];
    const bare = text.match(/#$/);
    return bare ? "" : null;
  };

  const tagItems = (() => {
    if (!tagsEnabled) return [];
    const query = getHashtagQuery(newItemText);
    if (query === null) return [];
    const lowerQuery = query.toLowerCase();
    const allTags = Object.keys(tagsIndex);
    const filtered = allTags
      .filter((k) => k.includes(lowerQuery))
      .slice(0, 9)
      .map((k) => ({ tag: k, display: k }));
    if (lowerQuery && !allTags.some((t) => t === lowerQuery)) {
      filtered.unshift({ tag: lowerQuery, display: lowerQuery });
    }
    return filtered;
  })();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemText.trim()) return;

    onSubmit(newItemText.trim());
    setNewItemText("");
    setShowSuggestions(false);
    setShowTagSuggestions(false);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setNewItemText(value);
    if (tagsEnabled) {
      const query = getHashtagQuery(value);
      if (query !== null) {
        if (inputRef.current) {
          const rect = inputRef.current.getBoundingClientRect();
          setTagPopupPos({ top: rect.bottom + 4, left: rect.left });
        }
        setShowTagSuggestions(true);
        setShowSuggestions(false);
        return;
      }
      setShowTagSuggestions(false);
    }
    if (shouldShowSuggestions && completedItems.length > 0) {
      setShowSuggestions(true);
    }
  };

  const handleTagCommand = (item: { tag: string; display: string }) => {
    const query = getHashtagQuery(newItemText);
    if (query !== null) {
      const prefix = newItemText.slice(0, newItemText.length - (query.length + 1));
      setNewItemText(`${prefix}#${item.tag} `);
    }
    setShowTagSuggestions(false);
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(e)) return;
    if (linkSuggestions.handleKeyDown(e)) return;
    if (!showTagSuggestions || !tagMentionsRef.current) return;
    if (e.key === "Escape") {
      setShowTagSuggestions(false);
      e.preventDefault();
      return;
    }
    const handled = tagMentionsRef.current.onKeyDown(e.nativeEvent);
    if (handled) e.preventDefault();
  };

  const handleInputFocus = () => {
    if (shouldShowSuggestions && completedItems.length > 0) {
      setShowSuggestions(true);
    }
  };

  const handleSuggestionClick = (itemId: string) => {
    if (onToggleCompletedItem) {
      onToggleCompletedItem(itemId, false);
      setShowSuggestions(false);
      setNewItemText("");
    }
  };

  const handleRecurrenceSubmit = (
    text: string,
    recurrence?: RecurrenceRule
  ) => {
    onSubmit(text, recurrence);
  };

  useEffect(() => {
    if (autoFocus && inputRef.current && !isMobileDevice()) {
      inputRef.current.focus({ preventScroll: true });
    }
  }, [focusKey, autoFocus]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(event.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };

    if (showSuggestions) {
      document.addEventListener("mousedown", handleClickOutside);
      return () =>
        document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showSuggestions]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        tagSuggestionsWrapperRef.current &&
        !tagSuggestionsWrapperRef.current.contains(event.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(event.target as Node)
      ) {
        setShowTagSuggestions(false);
      }
    };

    if (showTagSuggestions) {
      document.addEventListener("mousedown", handleClickOutside);
      return () =>
        document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showTagSuggestions]);

  return (
    <>
      <div className="lg:p-6 lg:border-b border-border bg-gradient-to-r from-background to-muted/20">
        <div
          className={`fixed transition-all duration-200 ease-in-out jotty-add-checklist-button-trigger bottom-12 z-20 toggle-mobile-input justify-center border border-border bg-background rounded-jotty p-1 lg:hidden ${
            user?.handedness === "left-handed" ? "left-[2.5%]" : "right-[2.5%]"
          }`}
        >
          <Button
            variant="outline"
            size="icon"
            onClick={() => setInputToggled(!inputToggled)}
            aria-label={inputToggled ? t("common.close") : t("common.add")}
          >
            {!inputToggled ? (
              <PlusSignIcon className="h-5 w-5" />
            ) : (
              <>
                {user?.handedness === "left-handed" ? (
                  <ArrowLeft01Icon className="h-5 w-5" />
                ) : (
                  <ArrowRight01Icon className="h-5 w-5" />
                )}
              </>
            )}
          </Button>
        </div>

        <div
          className={`fixed jotty-add-checklist-button ${
            inputToggled ? "active" : ""
          } ${
            user?.handedness === "left-handed" ? "left-handed" : "right-handed"
          } bottom-10 transition-all duration-200 ease-in-out lg:relative lg:bottom-auto lg:right-auto bg-background w-full border rounded-jotty lg:border-0 lg:max-w-full lg:left-auto border-border p-2 lg:p-0 z-20 lg:z-auto items-center`}
        >
          <form
            onSubmit={handleSubmit}
            className="flex gap-3 lg:flex-row lg:items-center"
          >
            <div className="relative flex-1 w-[60%] lg:w-auto">
              <input
                ref={inputRef}
                type="text"
                value={newItemText}
                onChange={handleInputChange}
                onFocus={handleInputFocus}
                onKeyDown={handleInputKeyDown}
                placeholder={placeholder}
                className="w-full px-4 py-3 border border-input bg-background rounded-jotty text-base focus:outline-none focus:ring-none focus:ring-ring focus:ring-offset-2 focus:border-ring transition-all duration-200 shadow-sm"
                disabled={isLoading}
              />
              {showTagSuggestions && tagItems.length > 0 && (
                <div
                  ref={tagSuggestionsWrapperRef}
                  style={{ position: "fixed", top: tagPopupPos.top, left: tagPopupPos.left }}
                  className="z-[9999]"
                >
                  <TagMentionsList
                    ref={tagMentionsRef}
                    items={tagItems}
                    command={handleTagCommand}
                  />
                </div>
              )}
              <ItemLinkPopup suggestions={linkSuggestions} />
              {!linkSuggestions.open &&
                showSuggestions &&
                filteredSuggestions.length > 0 &&
                newItemText.trim() !== "" && (
                  <div
                    ref={suggestionsRef}
                    className="absolute bottom-[110%] lg:bottom-auto lg:top-full w-[calc(100vw-2rem)] lg:w-auto left-0 right-0 mt-1 z-50"
                  >
                    <CompletedSuggestionsDropdown
                      completedItems={filteredSuggestions}
                      onSuggestionClick={handleSuggestionClick}
                    />
                  </div>
                )}
            </div>
            <div className="flex gap-2 lg:gap-3 items-center">
              {onBulkSubmit && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={onBulkSubmit}
                  disabled={isLoading}
                  title={t("checklists.bulkAddItems")}
                  className="px-3 lg:px-4 shadow-sm"
                >
                  <TaskAdd01Icon className="h-4 w-4 lg:mr-2" />
                  <span className="hidden lg:inline">
                    {t("checklists.bulk")}
                  </span>
                </Button>
              )}
              <div className="flex items-center">
                <Button
                  type="submit"
                  size="lg"
                  disabled={isLoading || !newItemText.trim()}
                  className={`px-4 lg:px-6 shadow-sm ${
                    user?.enableRecurrence === "enable"
                      ? "rounded-tr-none rounded-br-none"
                      : ""
                  }`}
                >
                  <Add01Icon className="h-4 w-4 lg:mr-2" />
                  <span className="hidden lg:inline">{submitButtonText}</span>
                </Button>

                {user?.enableRecurrence === "enable" && (
                  <Button
                    type="button"
                    size="lg"
                    onClick={() => setShowRecurrenceModal(true)}
                    disabled={isLoading || !newItemText.trim()}
                    title={t("checklists.addRecurringItem")}
                    className="px-3 lg:px-4 shadow-sm border-l-2 border-border rounded-tl-none rounded-bl-none"
                  >
                    <RefreshIcon className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>

      {showRecurrenceModal && user?.enableRecurrence === "enable" && (
        <AddItemWithRecurrenceModal
          initialItemText={newItemText.trim()}
          onClose={() => setShowRecurrenceModal(false)}
          onSubmit={handleRecurrenceSubmit}
          isLoading={isLoading}
        />
      )}
    </>
  );
};
