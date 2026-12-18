import type { SecondBrainOperationWarning } from "@/app/_types/second-brain";

export const secondBrainWarningMessage = (
  warnings: SecondBrainOperationWarning[] | undefined,
  t: (key: string) => string,
): string | null => {
  if (!warnings || warnings.length === 0) return null;
  return warnings
    .map((warning) =>
      warning === "log-not-updated"
        ? t("secondBrain.warnings.logNotUpdated")
        : t("secondBrain.warnings.dailyNotUpdated"),
    )
    .join(" ");
};
