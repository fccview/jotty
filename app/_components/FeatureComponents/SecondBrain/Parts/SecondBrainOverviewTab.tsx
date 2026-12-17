"use client";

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
import type { SecondBrainOverview } from "@/app/_types/second-brain";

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
  const counts = overview.countsByType;

  const stats = [
    {
      key: "total",
      title: t("secondBrain.overview.totalNotes"),
      value: overview.total,
      icon: <File02Icon className="h-5 w-5 text-primary" />,
    },
    {
      key: SecondBrainNoteTypes.IDEA,
      title: t("secondBrain.overview.ideas"),
      value: counts[SecondBrainNoteTypes.IDEA] || 0,
      icon: <Idea01Icon className="h-5 w-5 text-primary" />,
    },
    {
      key: SecondBrainNoteTypes.PROJECT,
      title: t("secondBrain.overview.projects"),
      value: counts[SecondBrainNoteTypes.PROJECT] || 0,
      icon: <Folder01Icon className="h-5 w-5 text-primary" />,
    },
    {
      key: SecondBrainNoteTypes.PERSON,
      title: t("secondBrain.overview.people"),
      value: counts[SecondBrainNoteTypes.PERSON] || 0,
      icon: <UserIcon className="h-5 w-5 text-primary" />,
    },
    {
      key: SecondBrainNoteTypes.CONCEPT,
      title: t("secondBrain.overview.knowledge"),
      value: counts[SecondBrainNoteTypes.CONCEPT] || 0,
      icon: <File02Icon className="h-5 w-5 text-primary" />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map((stat) => (
          <StatCard key={stat.key} title={stat.title} value={stat.value} icon={stat.icon} />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="lg:col-span-3 space-y-3">
          <h3 className="text-lg font-semibold text-foreground">
            {t("secondBrain.overview.recent")}
          </h3>
          {overview.recent.length === 0 ? (
            <InfoCard
              icon={<Idea01Icon className="h-5 w-5 text-primary" />}
              title={t("secondBrain.overview.empty")}
            >
              <p>{t("secondBrain.overview.quiet")}</p>
            </InfoCard>
          ) : (
            <div className="divide-y divide-border rounded-jotty border border-border bg-background">
              {overview.recent.map((note) => (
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
              {overview.daily ? (
                <Button
                  className="mt-3"
                  variant="outline"
                  size="sm"
                  onClick={() => router.push(itemHref(ItemTypes.NOTE, overview.daily!.uuid))}
                >
                  {t("secondBrain.overview.open")}
                </Button>
              ) : (
                <Button className="mt-3" variant="outline" size="sm" onClick={onOpenDaily}>
                  {t("secondBrain.daily.openToday")}
                </Button>
              )}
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
