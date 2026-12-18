"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight01Icon, Search01Icon } from "hugeicons-react";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { useToast } from "@/app/_providers/ToastProvider";
import { askUi } from "@/app/_utils/ui-api";
import { SecondBrainOps, UiAreas } from "@/app/_consts/ui-api";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import type { SecondBrainSearchHit } from "@/app/_types/second-brain";

export const SecondBrainFindTab = () => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SecondBrainSearchHit[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searched, setSearched] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (query.trim().length < 2 || isSearching) return;

    setIsSearching(true);
    try {
      const result = await askUi<SecondBrainSearchHit[]>(
        UiAreas.SECOND_BRAIN,
        SecondBrainOps.FIND,
        { query },
      );
      if (!result.success) {
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("secondBrain.errors.failed"),
        });
        return;
      }
      setResults(result.data || []);
      setSearched(true);
    } catch (error) {
      console.error("Second Brain search failed:", error);
      showToast({ type: "error", title: t("common.error"), message: t("secondBrain.errors.failed") });
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{t("secondBrain.find.title")}</h3>
        <p className="mt-1 text-md lg:text-sm text-muted-foreground">
          {t("secondBrain.find.description")}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Input
          id="secondBrainFindQuery"
          name="query"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("secondBrain.find.placeholder")}
          className="flex-1"
        />
        <Button type="submit" size="sm" disabled={query.trim().length < 2 || isSearching}>
          <Search01Icon className="h-4 w-4" />
          {isSearching ? t("secondBrain.find.searching") : t("secondBrain.find.search")}
        </Button>
      </form>

      {query.trim().length < 2 && (
        <p className="text-md lg:text-sm text-muted-foreground">{t("secondBrain.find.prompt")}</p>
      )}

      {searched && results.length === 0 && (
        <p className="text-md lg:text-sm text-muted-foreground">{t("secondBrain.find.noResults")}</p>
      )}

      {results.length > 0 && (
        <div className="divide-y divide-border rounded-jotty border border-border bg-background">
          {results.map((hit) => (
            <button
              key={hit.uuid}
              type="button"
              onClick={() => router.push(itemHref(ItemTypes.NOTE, hit.uuid))}
              className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/50"
            >
              <div className="min-w-0 space-y-1">
                <p className="text-md lg:text-sm font-medium text-foreground">{hit.title}</p>
                <p className="text-xs text-muted-foreground">
                  {hit.category} · {hit.type}
                </p>
                {hit.excerpt && (
                  <p className="text-md lg:text-sm text-muted-foreground">{hit.excerpt}</p>
                )}
              </div>
              <ArrowRight01Icon className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
