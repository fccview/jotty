import { useCallback, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { AppMode, ItemType } from "@/app/_types";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { capitalize } from "lodash";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import { search } from "@/app/_server/actions/search";
import { useShortcutBindings } from "@/app/_hooks/useShortcutBindings";
import { ShortcutId } from "@/app/_types/shortcuts";
import { matchesCombo, parseCombo } from "@/app/_utils/shortcut-utils";
import { isImeComposing } from "@/app/_utils/keyboard-utils";

interface useSearchProps {
  mode: AppMode;
  onModeChange?: (mode: AppMode) => void;
  onResultSelect?: () => void;
}

interface SearchResult {
  id: string;
  uuid?: string;
  title: string;
  type: ItemType;
  category?: string;
  content?: string;
}

export const useSearch = ({
  mode,
  onModeChange,
  onResultSelect,
}: useSearchProps) => {
  const router = useRouter();
  const { appSettings } = useAppMode();
  const { bindings, isMac } = useShortcutBindings();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [settledQuery, setSettledQuery] = useState("");
  const [isIndexing, setIsIndexing] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const latestSearch = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleSelectResult = useCallback(
    (result: SearchResult) => {
      if (!result.uuid) return;

      const targetPath = itemHref(result.type as ItemTypes, result.uuid);
      const targetMode = `${result.type}s` as AppMode;

      if (mode !== targetMode && onModeChange) {
        onModeChange(targetMode);
      }

      router.push(targetPath);
      setIsOpen(false);
      setQuery("");

      onResultSelect?.();
    },
    [mode, onModeChange, router, onResultSelect]
  );

  useEffect(() => {
    const performSearch = async (searchQuery: string) => {
      const ticket = ++latestSearch.current;
      const isLatest = () => ticket === latestSearch.current;

      if (!searchQuery.trim() || searchQuery.length < 2) {
        setResults([]);
        setIsIndexing(false);
        setSettledQuery(searchQuery);
        return;
      }

      try {
        const result = await search(searchQuery);
        if (!isLatest()) return;
        setIsIndexing(Boolean(result.indexing));
        if (result.success && result.data) {
          const formatted = result.data.map((item) => ({
            id: item.id,
            uuid: item.uuid,
            title:
              appSettings?.parseContent === "yes"
                ? item.title
                : capitalize(item.title?.replace(/-/g, " ")),
            type: item.type === "note" ? ItemTypes.NOTE : ItemTypes.CHECKLIST,
            category: item.category || "Uncategorized",
            content: item.content,
          }));
          setResults(formatted as SearchResult[]);
          setSelectedIndex(0);
        }
      } catch (error) {
        console.error("Search failed:", error);
      } finally {
        if (isLatest()) setSettledQuery(searchQuery);
      }
    };

    const debounceTimeout = setTimeout(() => performSearch(query), 300);
    return () => clearTimeout(debounceTimeout);
  }, [query, appSettings]);

  const isSearching = query.trim().length >= 2 && settledQuery !== query;

  useEffect(() => {
    const searchCombo = parseCombo(bindings[ShortcutId.OPEN_SEARCH]);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      if (searchCombo && matchesCombo(e, searchCombo, isMac)) {
        e.preventDefault();
        setIsOpen(true);
        inputRef.current?.focus();
        return;
      }
      if (!isOpen) return;

      switch (e.key) {
        case "Escape":
          setIsOpen(false);
          setQuery("");
          break;
        case "ArrowDown":
          e.preventDefault();
          setSelectedIndex((prev) => (prev + 1) % results.length);
          break;
        case "ArrowUp":
          e.preventDefault();
          setSelectedIndex(
            (prev) => (prev - 1 + results.length) % results.length
          );
          break;
        case "Enter":
          if (results[selectedIndex]) {
            e.preventDefault();
            handleSelectResult(results[selectedIndex]);
          }
          break;
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen, results, selectedIndex, handleSelectResult, bindings, isMac]);

  return {
    isOpen,
    setIsOpen,
    query,
    setQuery,
    results,
    selectedIndex,
    handleSelectResult,
    inputRef,
    containerRef,
    isSearching,
    isIndexing,
  };
};
