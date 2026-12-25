import { logout } from "@/app/_server/actions/auth";
import { forgetOfflinePages } from "./page-cache";
import { forgetOfflineSidebar } from "./sidebar-cache";

const _tidyUp = (): Promise<unknown> =>
  Promise.all([forgetOfflinePages(), forgetOfflineSidebar()]).catch((error) =>
    console.error("Could not clear the offline copies, signing out anyway:", error),
  );

export const signOut = async (): Promise<void> => {
  if (navigator.onLine) await _tidyUp();
  await logout();
};
