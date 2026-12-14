"use client";

import { cn } from "@/app/_utils/global-utils";
import { AppMode } from "@/app/_types";
import { SearchInput } from "./Parts/SearchInput";
import { SearchResults } from "./Parts/SearchResults";
import { useSearch } from "@/app/_hooks/useSearch";
import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { useShortcutBindings } from "@/app/_hooks/useShortcutBindings";
import { ShortcutId } from "@/app/_consts/shortcuts";
import { MENU_CLASS } from "@/app/_consts/styling";

interface SearchBarProps {
  mode: AppMode;
  onModeChange?: (mode: AppMode) => void;
  className?: string;
  autoFocus?: boolean;
  onResultSelect?: () => void;
}

export const SearchBar = ({
  mode,
  onModeChange,
  className,
  autoFocus = false,
  onResultSelect,
}: SearchBarProps) => {
  const t = useTranslations();
  const { labelOf } = useShortcutBindings();
  const {
    isOpen,
    setIsOpen,
    query,
    setQuery,
    results,
    selectedIndex,
    handleSelectResult,
    inputRef,
    containerRef,
    isIndexing,
    isSearching,
  } = useSearch({ mode, onModeChange, onResultSelect });

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 100);
    }
  }, [autoFocus, inputRef]);

  return (
    <div
      ref={containerRef}
      className={cn("relative", className)}
      onClick={(e) => e.stopPropagation()}
    >
      <SearchInput
        query={query}
        onQueryChange={setQuery}
        onClear={() => setQuery("")}
        onFocus={() => setIsOpen(true)}
        placeholder={t("common.searchPlaceholder", { shortcut: labelOf(ShortcutId.OPEN_SEARCH) })}
        inputRef={inputRef}
        className={cn("transition-all")}
      />

      {isOpen && query && (
        <div className={`absolute top-full left-0 right-0 mt-2 z-50 overflow-hidden ${MENU_CLASS}`}>
          <SearchResults
            results={results}
            selectedIndex={selectedIndex}
            onSelectResult={handleSelectResult}
            query={query}
            indexing={isIndexing}
            searching={isSearching}
          />
        </div>
      )}
    </div>
  );
};
