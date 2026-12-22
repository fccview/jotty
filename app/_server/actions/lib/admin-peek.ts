import type { SanitisedUser } from "@/app/_types";

export const adminPeek = async (
  user: Pick<SanitisedUser, "isAdmin" | "isSuperAdmin"> | null | undefined,
): Promise<boolean> => {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  if (!user.isAdmin) return false;

  try {
    const { getSettings } = await import("@/app/_server/actions/config");
    const settings = await getSettings();
    return settings.adminContentAccess !== "no";
  } catch (error) {
    console.error("Error checking content access:", error);
    return false;
  }
};
