"use client";

import { useTranslations } from "next-intl";
import { Calendar03Icon, File02Icon } from "hugeicons-react";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { InfoCard, InfoCardVariant } from "@/app/_components/GlobalComponents/Cards/InfoCard";
import type { SecondBrainOverview } from "@/app/_types/second-brain";

interface SecondBrainDailyTabProps {
  overview: SecondBrainOverview;
  today: string;
  onOpenDaily: () => void;
}

export const SecondBrainDailyTab = ({ overview, today, onOpenDaily }: SecondBrainDailyTabProps) => {
  const t = useTranslations();

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{t("secondBrain.daily.title")}</h3>
        <p className="mt-1 text-md lg:text-sm text-muted-foreground">
          {t("secondBrain.daily.description")}
        </p>
      </div>

      <InfoCard
        icon={<Calendar03Icon className="h-5 w-5 text-primary" />}
        title={t("secondBrain.daily.today", { date: today })}
        variant={InfoCardVariant.PRIMARY}
      >
        <p>{overview.daily ? t("secondBrain.daily.existing") : t("secondBrain.daily.missing")}</p>
        <Button className="mt-4" size="sm" onClick={onOpenDaily}>
          <File02Icon className="h-4 w-4" />
          {t("secondBrain.daily.openToday")}
        </Button>
      </InfoCard>
    </div>
  );
};
