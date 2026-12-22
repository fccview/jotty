import type { SanitisedUser } from "@/app/_types";

const CONTENT_ACCESS_DENIED = "no";

export const adminPeek = async (
  user: Pick<SanitisedUser, "isAdmin" | "isSuperAdmin"> | null | undefined,
): Promise<boolean> => {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  if (!user.isAdmin) return false;

  try {
    const { contentAccessPolicy } = await import("@/app/_server/actions/config/content-access");
    const policy = await contentAccessPolicy();
    if (!policy) {
      console.error("Content access policy unreadable, refusing admin peek");
      return false;
    }
    return policy !== CONTENT_ACCESS_DENIED;
  } catch (error) {
    console.error("Error checking content access:", error);
    return false;
  }
};
