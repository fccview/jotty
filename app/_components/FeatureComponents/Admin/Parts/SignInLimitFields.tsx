"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Dropdown } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import { Label } from "@/app/_components/GlobalComponents/FormElements/label";
import { MAX_SIGN_IN_ATTEMPTS, MAX_SIGN_IN_MINUTES } from "@/app/_consts/sign-in-limit";
import { getSignInSight } from "@/app/_server/actions/config";
import { SignInLimit, SignInSight } from "@/app/_types";
import { signInLimitFrom } from "@/app/_utils/sign-in-limit-utils";

interface SignInLimitFieldsProps {
  limit: SignInLimit;
  onChange: (limit: SignInLimit) => void;
  isSaved: boolean;
  disabled: boolean;
}

const NUMBER_FIELDS = [
  { field: "attempts", key: "signInLimitAttempts", max: MAX_SIGN_IN_ATTEMPTS },
  { field: "windowMinutes", key: "signInLimitWindow", max: MAX_SIGN_IN_MINUTES },
  { field: "waitMinutes", key: "signInLimitWait", max: MAX_SIGN_IN_MINUTES },
] as const;

export const SignInLimitFields = ({ limit, onChange, isSaved, disabled }: SignInLimitFieldsProps) => {
  const t = useTranslations("admin");
  const tCommon = useTranslations("common");
  const [sight, setSight] = useState<SignInSight | null>(null);

  useEffect(() => {
    if (!isSaved) return;

    getSignInSight()
      .then((result) => setSight(result.data ?? null))
      .catch((error) => console.error("Could not ask which address Jotty sees:", error));
  }, [isSaved]);

  const sightLine = !sight
    ? null
    : sight.isUnguarded
      ? t("signInLimitOff")
      : sight.address
        ? t("signInLimitSeen", { address: sight.address })
        : t("signInLimitUnknown");

  return (
    <div className="space-y-6">
      <div>
        <Label htmlFor="signInLimit" className="block mb-3">
          {t("signInLimit")}
        </Label>
        <Dropdown
          id="signInLimit"
          value={limit.enabled}
          onChange={(value) => onChange(value === "no" ? { ...signInLimitFrom(limit), enabled: "no" } : { ...limit, enabled: "yes" })}
          options={[
            { id: "yes", name: tCommon("yes") },
            { id: "no", name: tCommon("no") },
          ]}
          disabled={disabled}
        />
        <span className="text-md lg:text-xs text-muted-foreground">
          {t("signInLimitDescription")} {sightLine}
        </span>
      </div>
      {limit.enabled === "yes" && (
        <div className="grid gap-6 md:grid-cols-2">
          {NUMBER_FIELDS.map(({ field, key, max }) => (
            <Input
              key={field}
              id={key}
              label={t(key)}
              description={t(`${key}Description`)}
              type="number"
              min="1"
              max={String(max)}
              value={limit[field] ? String(limit[field]) : ""}
              onChange={(e) => onChange({ ...limit, [field]: Number(e.target.value) })}
              disabled={disabled}
            />
          ))}
          <Input
            id="signInLimitHeader"
            label={t("signInLimitHeader")}
            description={t("signInLimitHeaderDescription")}
            type="text"
            value={limit.addressHeader}
            onChange={(e) => onChange({ ...limit, addressHeader: e.target.value.trim().toLowerCase() })}
            disabled={disabled}
          />
        </div>
      )}
    </div>
  );
};
