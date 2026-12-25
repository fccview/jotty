"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { HeldName } from "@/app/_types";

interface NamesOnHoldProps {
  holds: HeldName[];
  onRetry: (username: string) => void;
  retrying: string | null;
}

export const NamesOnHold = ({ holds, onRetry, retrying }: NamesOnHoldProps) => {
  const t = useTranslations();

  if (holds.length === 0) return null;

  return (
    <section className="space-y-3 mt-6">
      <h3 className="text-lg font-semibold text-foreground">{t("admin.namesOnHold")}</h3>
      <p className="text-md lg:text-sm text-muted-foreground">{t("admin.namesOnHoldHelp")}</p>
      {holds.map(({ username, newName, left, unread, files }) => (
        <div
          key={username}
          className="bg-card border border-border rounded-jotty p-4 flex items-center justify-between gap-3"
        >
          <div className="space-y-1">
            {left.length > 0 && (
              <p className="text-foreground">
                {newName
                  ? t("admin.nameOnHoldRenamed", { username, newName })
                  : t("admin.nameOnHoldDeleted", { username })}
              </p>
            )}
            {left.length === 0 && !unread && !files && (
              <p className="text-foreground">{t("admin.nameStillOnHold", { username })}</p>
            )}
            {files && <p className="text-foreground">{t("admin.nameOnHoldFiles", { username })}</p>}
            {unread && <p className="text-foreground">{t("admin.nameOnHoldUnread", { username })}</p>}
            {left.map(({ owner, count }) => (
              <p key={owner} className="text-md lg:text-sm text-muted-foreground">
                {t("admin.nameOnHoldRow", { username, owner, count })}
              </p>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onRetry(username)}
            disabled={retrying === username}
          >
            {t("common.retry")}
          </Button>
        </div>
      ))}
    </section>
  );
};
