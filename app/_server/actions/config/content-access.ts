import fs from "fs/promises";
import path from "path";
import type { AppSettings } from "@/app/_types";

type Policy = NonNullable<AppSettings["adminContentAccess"]>;

const DEFAULT_POLICY: Policy = "yes";
const _settingsFiles = () =>
  ["data", "config"].map((folder) => path.join(process.cwd(), folder, "settings.json"));

const _policyIn = async (file: string): Promise<Policy | null | undefined> => {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(file, "utf-8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("settings are not an object");
    }
    return (parsed as Partial<AppSettings>).adminContentAccess || DEFAULT_POLICY;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    console.error("Could not read the admin content access policy from", file, error);
    return null;
  }
};

export const contentAccessPolicy = async (): Promise<Policy | null> => {
  for (const file of _settingsFiles()) {
    const policy = await _policyIn(file);
    if (policy !== undefined) return policy;
  }
  return DEFAULT_POLICY;
};
