"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Alert02Icon, ArrowRight01Icon } from "hugeicons-react";
import { Dropdown, type DropdownOption } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { StatCard } from "@/app/_components/GlobalComponents/Cards/StatCard";
import { InfoCard, InfoCardVariant } from "@/app/_components/GlobalComponents/Cards/InfoCard";
import { useToast } from "@/app/_providers/ToastProvider";
import { askUi } from "@/app/_utils/ui-api";
import { SecondBrainOps, UiAreas } from "@/app/_consts/ui-api";
import { ItemTypes } from "@/app/_types/enums";
import { cn, itemHref } from "@/app/_utils/global-utils";
import type {
  SecondBrainHealthReport,
  SecondBrainHealthScope,
  SecondBrainHealthSeverity,
} from "@/app/_types/second-brain";

const severityClasses: Record<SecondBrainHealthSeverity, string> = {
  error: "bg-destructive/10 text-destructive border-destructive/20",
  warning: "bg-amber-500/10 text-amber-700 border-amber-500/20 dark:text-amber-400",
  info: "bg-muted text-muted-foreground border-border",
};

export const SecondBrainHealthTab = () => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [scope, setScope] = useState<SecondBrainHealthScope>("second-brain");
  const [report, setReport] = useState<SecondBrainHealthReport | null>(null);
  const [isScanning, setIsScanning] = useState(false);

  const scopeOptions: DropdownOption[] = [
    { id: "second-brain", name: t("secondBrain.health.scopeBrain") },
    { id: "all", name: t("secondBrain.health.scopeAll") },
  ];

  const scan = async () => {
    setIsScanning(true);
    try {
      const result = await askUi<SecondBrainHealthReport>(
        UiAreas.SECOND_BRAIN,
        SecondBrainOps.HEALTH,
        { scope },
      );
      if (!result.success || !result.data) {
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("secondBrain.errors.failed"),
        });
        return;
      }
      setReport(result.data);
    } catch (error) {
      console.error("Second Brain health scan failed:", error);
      showToast({ type: "error", title: t("common.error"), message: t("secondBrain.errors.failed") });
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{t("secondBrain.health.title")}</h3>
        <p className="mt-1 text-md lg:text-sm text-muted-foreground">
          {t("secondBrain.health.description")}
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="w-full max-w-xs space-y-2">
          <label className="text-md lg:text-sm font-medium text-foreground">
            {t("secondBrain.health.scope")}
          </label>
          <Dropdown
            value={scope}
            options={scopeOptions}
            onChange={(value) => setScope(value as SecondBrainHealthScope)}
          />
        </div>
        <Button size="sm" onClick={scan} disabled={isScanning}>
          <Alert02Icon className="h-4 w-4" />
          {isScanning ? t("secondBrain.health.scanning") : t("secondBrain.health.scan")}
        </Button>
      </div>

      {report && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              title={t("secondBrain.health.scanned", { count: report.summary.scanned })}
              value={report.summary.scanned}
              icon={<Alert02Icon className="h-5 w-5 text-primary" />}
            />
            <StatCard
              title={t("secondBrain.health.errors")}
              value={report.summary.errors}
              icon={<Alert02Icon className="h-5 w-5 text-destructive" />}
            />
            <StatCard
              title={t("secondBrain.health.warnings")}
              value={report.summary.warnings}
              icon={<Alert02Icon className="h-5 w-5 text-amber-500" />}
            />
            <StatCard
              title={t("secondBrain.health.info")}
              value={report.summary.info}
              icon={<Alert02Icon className="h-5 w-5 text-muted-foreground" />}
            />
          </div>

          {report.findings.length === 0 ? (
            <InfoCard
              icon={<Alert02Icon className="h-5 w-5 text-primary" />}
              title={t("secondBrain.health.clean")}
              variant={InfoCardVariant.PRIMARY}
            >
              <p>{t("secondBrain.health.healthy")}</p>
            </InfoCard>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{t("secondBrain.health.fixHint")}</p>
              <div className="divide-y divide-border rounded-jotty border border-border bg-background">
                {report.findings.map((finding, index) => (
                  <div key={`${finding.code}-${finding.noteUuid || ""}-${finding.target || ""}-${index}`} className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "rounded-jotty border px-2 py-0.5 text-xs font-medium uppercase",
                          severityClasses[finding.severity],
                        )}
                      >
                        {t(`secondBrain.health.severity.${finding.severity}`)}
                      </span>
                      <span className="text-xs text-muted-foreground">{finding.code}</span>
                    </div>
                    <p className="mt-2 text-md lg:text-sm text-foreground">
                      {t(`secondBrain.${finding.messageKey}`, finding.messageValues)}
                    </p>
                    {finding.target && finding.code !== "duplicate-title" && (
                      <p className="mt-1 text-xs text-muted-foreground">{finding.target}</p>
                    )}
                    {finding.noteUuid && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-3"
                        onClick={() => router.push(itemHref(ItemTypes.NOTE, finding.noteUuid!))}
                      >
                        {finding.noteTitle || t("secondBrain.health.openNote")}
                        <ArrowRight01Icon className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
