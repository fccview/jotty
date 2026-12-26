import { PERSONAL_CACHES } from "@/app/_consts/offline";

export const forgetOfflinePages = async (): Promise<void> => {
  if (!("caches" in globalThis)) return;
  await Promise.all(PERSONAL_CACHES.map((name) => caches.delete(name)));
};
