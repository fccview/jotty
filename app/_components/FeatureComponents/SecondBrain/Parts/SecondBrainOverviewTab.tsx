"use client";

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ArrowRight01Icon,
  Calendar03Icon,
  File02Icon,
  Folder01Icon,
  Idea01Icon,
  UserIcon,
} from "hugeicons-react";
import { StatCard } from "@/app/_components/GlobalComponents/Cards/StatCard";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { InfoCard } from "@/app/_components/GlobalComponents/Cards/InfoCard";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import { SecondBrainNoteTypes } from "@/app/_types/second-brain";
import type {
  SecondBrainCategoryType,
  SecondBrainNoteSummary,
  SecondBrainOverview,
} from "@/app/_types/second-brain";
import { useToast } from "@/app/_providers/ToastProvider";
import { askUi } from "@/app/_utils/ui-api";
import { SecondBrainOps, UiAreas } from "@/app/_consts/ui-api";

interface SecondBrainOverviewTabProps {
  overview: SecondBrainOverview;
  onOpenDaily: () => void;
}

const formatDate = (value: string): string => value.slice(0, 10);

export const SecondBrainOverviewTab = ({
  overview,
  onOpenDaily,
}: SecondBrainOverviewTabProps) => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const counts = overview.countsByType;
  const [activeCategory, setActiveCategory] = useState<SecondBrainCategoryType | null>(null);
  const [categoryNotes, setCategoryNotes] = useState<SecondBrainNoteSummary[]>([]);
  const [isLoadingCategory, setIsLoadingCategory] = useState(false);
  const categoryRequest = useRef(0);

  const stats: Array<{
    key: string;
    title: string;
    value: number;
    icon: ReactNode;
    category: SecondBrainCategoryType | null;
  }> = [
    {
      key: "total",
      title: t("secondBrain.overview.totalNotes"),
      value: overview.total,
      icon: <File02Icon className="h-5 w-5 text-primary" />,
      category: null,
    },
    {
      key: SecondBrainNoteTypes.IDEA,
      title: t("secondBrain.overview.ideas"),
      value: counts[SecondBrainNoteTypes.IDEA] || 0,
      icon: <Idea01Icon className="h-5 w-5 text-primary" />,
      category: SecondBrainNoteTypes.IDEA,
    },
    {
      key: SecondBrainNoteTypes.PROJECT,
      title: t("secondBrain.overview.projects"),
      value: counts[SecondBrainNoteTypes.PROJECT] || 0,
      icon: <Folder01Icon className="h-5 w-5 text-primary" />,
      category: SecondBrainNoteTypes.PROJECT,
    },
    {
      key: SecondBrainNoteTypes.PERSON,
      title: t("secondBrain.overview.people"),
      value: counts[SecondBrainNoteTypes.PERSON] || 0,
      icon: <UserIcon className="h-5 w-5 text-primary" />,
      category: SecondBrainNoteTypes.PERSON,
    },
    {
      key: SecondBrainNoteTypes.CONCEPT,
      title: t("secondBrain.overview.knowledge"),
      value: counts[SecondBrainNoteTypes.CONCEPT] || 0,
      icon: <File02Icon className="h-5 w-5 text-primary" />,
      category: SecondBrainNoteTypes.CONCEPT,
    },
  ];

  const selectCategory = async (category: SecondBrainCategoryType | null) => {
    const requestId = ++categoryRequest.current;
    setActiveCategory(category);
    setCategoryNotes([]);
    if (!category) {
      setIsLoadingCategory(false);
      return;
    }

    setIsLoadingCategory(true);
    try {
      const result = await askUi<SecondBrainNoteSummary[]>(
        UiAreas.SECOND_BRAIN,
        SecondBrainOps.BY_TYPE,
        { type: category },
      );
      if (requestId !== categoryRequest.current) return;
      if (!result.success) {
        setActiveCategory(null);
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("secondBrain.errors.failed"),
        });
        return;
      }
      setCategoryNotes(result.data || []);
    } catch (error) {
      if (requestId !== categoryRequest.current) return;
      console.error("Second Brain category lookup failed:", error);
      setActiveCategory(null);
      showToast({
        type: "error",
        title: t("common.error"),
        message: t("secondBrain.errors.failed"),
      });
    } finally {
      if (requestId === categoryRequest.current) setIsLoadingCategory(false);
    }
  };

  const visibleNotes = activeCategory ? categoryNotes : overview.recent;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map((stat) => (
          <StatCard
            key={stat.key}
            title={stat.title}
            value={stat.value}
            icon={stat.icon}
            onClick={
              stat.category
                ? () =>
                    selectCategory(
                      activeCategory === stat.category ? null : stat.category,
                    )
                : undefined
            }
            active={stat.category !== null && activeCategory === stat.category}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="lg:col-span-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-foreground">
              {activeCategory
                ? t(`secondBrain.types.${activeCategory}`)
                : t("secondBrain.overview.recent")}
            </h3>
            {activeCategory && (
              <Button type="button" variant="ghost" size="sm" onClick={() => selectCategory(null)}>
                {t("secondBrain.overview.clearFilter")}
              </Button>
            )}
          </div>
          {activeCategory && isLoadingCategory ? (
            <p className="text-md lg:text-sm text-muted-foreground">
              {t("secondBrain.overview.loading")}
            </p>
          ) : visibleNotes.length === 0 ? (
            <InfoCard
              icon={<Idea01Icon className="h-5 w-5 text-primary" />}
              title={
                activeCategory
                  ? t("secondBrain.overview.categoryEmpty")
                  : t("secondBrain.overview.empty")
              }
            >
              <p>
                {activeCategory
                  ? t("secondBrain.overview.categoryEmptyHint")
                  : t("secondBrain.overview.quiet")}
              </p>
            </InfoCard>
          ) : (
            <div className="divide-y divide-border rounded-jotty border border-border bg-background">
              {visibleNotes.map((note) => (
                <button
                  key={note.uuid}
                  type="button"
                  onClick={() => router.push(itemHref(ItemTypes.NOTE, note.uuid))}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-md lg:text-sm font-medium text-foreground">
                      {note.title}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {note.category} · {note.type} · {formatDate(note.updatedAt)}
                    </p>
                  </div>
                  <ArrowRight01Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-2 space-y-3">
          <h3 className="text-lg font-semibold text-foreground">
            {t("secondBrain.overview.quickLinks")}
          </h3>
          <div className="space-y-3">
            <div className="rounded-jotty border border-border bg-background p-4">
              <div className="flex items-center gap-2 text-md lg:text-sm font-medium text-foreground">
                <Calendar03Icon className="h-4 w-4 text-primary" />
                {t("secondBrain.overview.daily")}
              </div>
              <Button className="mt-3" variant="outline" size="sm" onClick={onOpenDaily}>
                {overview.daily ? t("secondBrain.overview.open") : t("secondBrain.daily.openToday")}
              </Button>
            </div>

            <div className="rounded-jotty border border-border bg-background p-4">
              <div className="flex items-center gap-2 text-md lg:text-sm font-medium text-foreground">
                <File02Icon className="h-4 w-4 text-primary" />
                {t("secondBrain.overview.index")}
              </div>
              {overview.index ? (
                <Button
                  className="mt-3"
                  variant="outline"
                  size="sm"
                  onClick={() => router.push(itemHref(ItemTypes.NOTE, overview.index!.uuid))}
                >
                  {t("secondBrain.overview.open")}
                </Button>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("secondBrain.overview.notCreated")}
                </p>
              )}
            </div>

            <div className="rounded-jotty border border-border bg-background p-4">
              <div className="flex items-center gap-2 text-md lg:text-sm font-medium text-foreground">
                <Idea01Icon className="h-4 w-4 text-primary" />
                {t("secondBrain.overview.manual")}
              </div>
              {overview.operatingManual ? (
                <Button
                  className="mt-3"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    router.push(itemHref(ItemTypes.NOTE, overview.operatingManual!.uuid))
                  }
                >
                  {t("secondBrain.overview.open")}
                </Button>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("secondBrain.overview.notCreated")}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
