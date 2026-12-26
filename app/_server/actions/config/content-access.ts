import type { AppSettings } from "@/app/_types";
import { storedSettings } from "./stored-settings";

type Policy = NonNullable<AppSettings["adminContentAccess"]>;

const DEFAULT_POLICY: Policy = "yes";

export const contentAccessPolicy = async (): Promise<Policy | null> => {
  const settings = await storedSettings();
  return settings && (settings.adminContentAccess || DEFAULT_POLICY);
};
