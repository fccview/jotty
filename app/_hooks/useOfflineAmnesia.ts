"use client";

import { useEffect } from "react";
import { forgetOfflinePages } from "@/app/_utils/offline/page-cache";
import { forgetOfflineSidebar } from "@/app/_utils/offline/sidebar-cache";

export const useOfflineAmnesia = () => {
  useEffect(() => {
    forgetOfflineSidebar().catch((error) => console.error("Could not clear the offline sidebar:", error));
    forgetOfflinePages().catch((error) => console.error("Could not clear the offline pages:", error));
  }, []);
};
