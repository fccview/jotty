"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Alert02Icon,
  Calendar03Icon,
  Idea01Icon,
  NoteAddIcon,
  Search01Icon,
  Settings01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import {
  Calendar03Icon as Calendar03IconSolid,
  Idea01Icon as Idea01IconSolid,
} from "hugeicons-react";
import { PageHeader } from "@/app/_components/GlobalComponents/Layout/PageHeader";
import { PanelTabs, type PanelTab } from "@/app/_components/GlobalComponents/Tabs/PanelTabs";
import { InfoCard, InfoCardVariant } from "@/app/_components/GlobalComponents/Cards/InfoCard";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { useToast } from "@/app/_providers/ToastProvider";
import {
  initializeSecondBrain,
  openSecondBrainDaily,
} from "@/app/_server/actions/second-brain";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import type { SecondBrainOverview } from "@/app/_types/second-brain";
import { SecondBrainOverviewTab } from "./Parts/SecondBrainOverviewTab";
import { SecondBrainCaptureTab } from "./Parts/SecondBrainCaptureTab";
import { SecondBrainDailyTab } from "./Parts/SecondBrainDailyTab";
import { SecondBrainFindTab } from "./Parts/SecondBrainFindTab";
import { SecondBrainThinkTab } from "./Parts/SecondBrainThinkTab";
import { SecondBrainHealthTab } from "./Parts/SecondBrainHealthTab";
import { SecondBrainToolsTab } from "./Parts/SecondBrainToolsTab";
import { secondBrainWarningMessage } from "./warnings";

type TabId = "overview" | "capture" | "daily" | "find" | "think" | "health" | "tools";

interface SecondBrainPageClientProps {
  initialOverview: SecondBrainOverview;
  today: string;
}

export const SecondBrainPageClient = ({ initialOverview, today }: SecondBrainPageClientProps) => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [overview, setOverview] = useState(initialOverview);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [isWorking, setIsWorking] = useState(false);

  useEffect(() => {
    setOverview(initialOverview);
  }, [initialOverview]);

  const tabs: PanelTab<TabId>[] = [
    { id: "overview", icon: Idea01Icon, label: t("secondBrain.tabs.overview") },
    { id: "capture", icon: NoteAddIcon, label: t("secondBrain.tabs.capture") },
    { id: "daily", icon: Calendar03Icon, label: t("secondBrain.tabs.daily") },
    { id: "find", icon: Search01Icon, label: t("secondBrain.tabs.find") },
    { id: "think", icon: SparklesIcon, label: t("secondBrain.tabs.think") },
    { id: "health", icon: Alert02Icon, label: t("secondBrain.tabs.health") },
    { id: "tools", icon: Settings01Icon, label: t("secondBrain.tabs.tools") },
  ];

  const setup = async () => {
    if (isWorking) return;
    setIsWorking(true);
    try {
      const result = await initializeSecondBrain();
      if (!result.success || !result.data) {
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("secondBrain.errors.failed"),
        });
        return;
      }
      setOverview(result.data);
      const warning = secondBrainWarningMessage(result.data.warnings, t);
      showToast(
        warning
          ? {
              type: "info",
              title: t("common.warning"),
              message: warning,
            }
          : { type: "success", title: t("common.success") },
      );
      router.refresh();
    } catch (error) {
      console.error("Second Brain setup failed:", error);
      showToast({ type: "error", title: t("common.error"), message: t("secondBrain.errors.failed") });
    } finally {
      setIsWorking(false);
    }
  };

  const openDaily = async () => {
    if (isWorking) return;
    setIsWorking(true);
    try {
      const result = await openSecondBrainDaily();
      if (!result.success || !result.data) {
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("secondBrain.errors.failed"),
        });
        return;
      }
      router.push(itemHref(ItemTypes.NOTE, result.data.uuid));
    } catch (error) {
      console.error("Second Brain daily note failed:", error);
      showToast({ type: "error", title: t("common.error"), message: t("secondBrain.errors.failed") });
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div className="jotty-second-brain-page space-y-6">
      <PageHeader
        title={t("secondBrain.title")}
        description={t("secondBrain.subtitle")}
        showBackButton={false}
        actionButton={{
          text: isWorking ? t("secondBrain.daily.creating") : t("secondBrain.daily.openToday"),
          onClick: openDaily,
          icon: <Calendar03IconSolid className="h-4 w-4" />,
        }}
      />

      {!overview.initialized && (
        <InfoCard
          icon={<Idea01IconSolid className="h-5 w-5 text-primary" />}
          title={t("secondBrain.setup.title")}
          variant={InfoCardVariant.PRIMARY}
        >
          <p>{t("secondBrain.setup.description")}</p>
          <Button className="mt-4" size="sm" onClick={setup} disabled={isWorking}>
            {isWorking ? t("secondBrain.setup.working") : t("secondBrain.setup.button")}
          </Button>
        </InfoCard>
      )}

      <div className="rounded-jotty border border-border bg-card">
        <PanelTabs
          tabs={tabs}
          active={activeTab}
          onSelect={setActiveTab}
          label={t("secondBrain.title")}
        />
        <div className="p-4 lg:p-6">
          <div hidden={activeTab !== "overview"}>
            <SecondBrainOverviewTab overview={overview} onOpenDaily={openDaily} />
          </div>
          <div hidden={activeTab !== "capture"}>
            <SecondBrainCaptureTab onChanged={() => router.refresh()} />
          </div>
          <div hidden={activeTab !== "daily"}>
            <SecondBrainDailyTab overview={overview} today={today} onOpenDaily={openDaily} />
          </div>
          <div hidden={activeTab !== "find"}>
            <SecondBrainFindTab />
          </div>
          <div hidden={activeTab !== "think"}>
            <SecondBrainThinkTab
              aiConfigured={overview.aiConfigured}
              onChanged={() => router.refresh()}
            />
          </div>
          <div hidden={activeTab !== "health"}>
            <SecondBrainHealthTab />
          </div>
          <div hidden={activeTab !== "tools"}>
            <SecondBrainToolsTab onChanged={() => router.refresh()} />
          </div>
        </div>
      </div>
    </div>
  );
};
