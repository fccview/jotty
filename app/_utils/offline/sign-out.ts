import { logout } from "@/app/_server/actions/auth";
import { forgetOfflinePages } from "./page-cache";

const _tidyUp = (): Promise<void> =>
  forgetOfflinePages().catch((error) =>
    console.error("Could not clear the saved pages, signing out anyway:", error),
  );

export const signOut = async (): Promise<void> => {
  if (navigator.onLine) await _tidyUp();
  await logout();
};
