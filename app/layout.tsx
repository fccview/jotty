import "@fontsource-variable/work-sans";
import "@fontsource-variable/google-sans-code";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/inter";
import type { Metadata, Viewport } from "next";
import "@/app/_styles/globals.css";
import { ThemeProvider } from "@/app/_providers/ThemeProvider";
import { AppModeProvider } from "@/app/_providers/AppModeProvider";
import { ToastProvider } from "@/app/_providers/ToastProvider";
import { NavigationGuardProvider } from "@/app/_providers/NavigationGuardProvider";
import { EmojiProvider } from "@/app/_providers/EmojiProvider";
import { InstallPrompt } from "@/app/_components/GlobalComponents/Prompts/InstallPrompt";
import { ThemeStudio } from "@/app/_components/FeatureComponents/ThemeStudio/ThemeStudio";
import { UpdatePrompt } from "@/app/_components/GlobalComponents/Pwa/UpdatePrompt";
import { ServiceWorkerRegister } from "@/app/_components/GlobalComponents/Pwa/ServiceWorkerRegister";
import { getSettings } from "@/app/_server/actions/config";
import { DynamicFavicon } from "@/app/_components/GlobalComponents/Layout/Logo/DynamicFavicon";
import { ShortcutProvider } from "@/app/_providers/ShortcutsProvider";
import { getCategories } from "@/app/_server/actions/category";
import { Modes } from "./_types/enums";
import { getCurrentUser, getUsers } from "./_server/actions/users";
import { readPackageVersion } from "@/app/_server/actions/config";
import { headers } from "next/headers";
import {
  themeInitScript,
  getThemeBackgroundColor,
  OWNER_THEME_ATTR,
  inlineJson,
} from "./_consts/themes";
import { THEME_COLOR_META } from "./_utils/theme-color-utils";
import { PUBLIC_ROUTE_PREFIX } from "./_consts/sharing";
import { loadCustomThemes } from "./_server/actions/config";
import { getUserChecklists } from "./_server/actions/checklist/queries";
import { getUserNotes } from "./_server/actions/note/queries";
import { sidebarSnapshot } from "./_server/actions/sidebar/listing";
import type { SidebarEntry } from "./_types";
import { libraryStatsOf } from "./_utils/catalog-utils";
import { buildTagsIndex } from "./_utils/tag-utils";

import SuppressWarnings from "./_components/GlobalComponents/Layout/SuppressWarnings";
import {
  allShared,
  sharedForUser,
  globalShares,
} from "./_server/actions/share/queries";
import { generateWebManifest } from "./_utils/global-utils";
import { readJsonFile, writeJsonFile } from "./_server/actions/file";
import path from "path";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { getAvailableLocalesWithNames } from "@/app/_utils/locale-utils";
import { KonamiProvider } from "./_providers/KonamiProvider";
import { WebSocketProvider } from "./_providers/WebSocketProvider";
import { isEnvEnabled } from "./_utils/env-utils";
import {
  ADMIN_BORDER_RADIUS_VAR,
  USER_BORDER_RADIUS_VAR,
  USER_NOTE_FONT_SIZE_VAR,
  USER_NOTE_LINE_HEIGHT_VAR,
  normaliseNoteFontSize,
  normaliseNoteLineHeight,
  noteFontSizeToPx,
  noteLineHeightToCss,
  radiusToRem,
} from "./_consts/styling";

const serverThemeId = (isRwMarkable?: boolean, preferredTheme?: string) =>
  isRwMarkable ? "rwmarkable-dark" : preferredTheme || "dark";

export const generateMetadata = async (): Promise<Metadata> => {
  const settings = await getSettings();
  const ogName = settings?.isRwMarkable ? "rwMarkable" : "jotty·page";
  const appName = settings?.appName || ogName;
  const appVersion = (await readPackageVersion()).data ?? "";
  const appDescription =
    settings?.appDescription ||
    "A simple, fast, and lightweight checklist and notes application";
  const app16x16Icon =
    settings?.["16x16Icon"] || "/app-icons/favicon-16x16.png";
  const app32x32Icon =
    settings?.["32x32Icon"] || "/app-icons/favicon-32x32.png";
  const app180x180Icon =
    settings?.["180x180Icon"] || "/app-icons/apple-touch-icon.png";
  const app512x512Icon =
    settings?.["512x512Icon"] || "/app-icons/android-chrome-512x512.png";
  const app192x192Icon =
    settings?.["192x192Icon"] || "/app-icons/android-chrome-192x192.png";

  const themeColor = getThemeBackgroundColor(
    serverThemeId(settings?.isRwMarkable),
  );

  const manifest = JSON.parse(
    generateWebManifest(
      appName,
      appDescription,
      app16x16Icon,
      app32x32Icon,
      app180x180Icon,
      app512x512Icon,
      app192x192Icon,
      themeColor,
      appVersion,
    ),
  );

  try {
    const manifestPath = path.join("data", "site.webmanifest");
    const stored = await readJsonFile(manifestPath);
    if (JSON.stringify(stored) !== JSON.stringify(manifest)) {
      await writeJsonFile(manifest, manifestPath);
    }
  } catch (error) {
    console.error(
      "Your data and/or config folders seem to be using the wrong permissions, please fix them by following the instructions here: https://github.com/fccview/jotty/blob/main/howto/DOCKER.md and/or setting the correct env variables from here: https://github.com/fccview/jotty/blob/main/howto/ENV-VARIABLES.md",
      error,
    );
  }

  return {
    title: appName,
    description: appDescription,
    icons: {
      icon: [
        {
          url: app16x16Icon,
          sizes: "16x16",
          type: "image/png",
        },
        {
          url: app32x32Icon,
          sizes: "32x32",
          type: "image/png",
        },
      ],
      apple: [
        {
          url: app180x180Icon,
          sizes: "180x180",
          type: "image/png",
        },
      ],
    },
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      title: appName,
    },
  };
};

export async function generateViewport(): Promise<Viewport> {
  const pwaZoomEnabled = isEnvEnabled(process.env.ENABLE_PWA_ZOOM);

  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    ...(!pwaZoomEnabled && { maximumScale: 1, userScalable: false }),
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = (await headers()).get("x-pathname");
  const isPublicRoute = pathname?.startsWith(PUBLIC_ROUTE_PREFIX);
  const settings = await getSettings();
  const appName =
    settings?.appName || (settings?.isRwMarkable ? "rwMarkable" : "jotty·page");
  const user = await getCurrentUser();
  const viewerTheme = isPublicRoute ? undefined : user?.preferredTheme;
  const appVersion = await readPackageVersion();
  const customThemes = await loadCustomThemes();
  const stopCheckUpdates = process.env.STOP_CHECK_UPDATES;
  const users = isPublicRoute || !user ? [] : await getUsers();
  const noteCategories = user
    ? await getCategories(Modes.NOTES)
    : { success: false, data: [] };
  const checklistCategories = user
    ? await getCategories(Modes.CHECKLISTS)
    : { success: false, data: [] };
  const messages = await getMessages();

  const [
    notesResult,
    checklistsResult,
    allSharedItems,
    userSharedItems,
    globalSharing,
    availableLocales,
  ] = await Promise.all([
    user && !isPublicRoute
      ? getUserNotes({
          username: user.username,
          metadataOnly: true,
          preserveOrder: true,
        })
      : Promise.resolve({ success: false, data: [] }),
    user && !isPublicRoute
      ? getUserChecklists({
          username: user.username,
          metadataOnly: true,
          preserveOrder: true,
        })
      : Promise.resolve({ success: false, data: [] }),
    user && !isPublicRoute
      ? allShared(user)
      : Promise.resolve({
          notes: [],
          checklists: [],
          public: { notes: [], checklists: [] },
        }),
    user && !isPublicRoute
      ? sharedForUser(user.username)
      : Promise.resolve({ notes: [], checklists: [] }),
    user && !isPublicRoute ? globalShares(user) : Promise.resolve(null),
    getAvailableLocalesWithNames(),
  ]);

  const notes = notesResult.success ? notesResult.data || [] : [];
  const checklists = checklistsResult.success
    ? checklistsResult.data || []
    : [];
  const sidebar =
    user && !isPublicRoute
      ? {
          [Modes.NOTES]: sidebarSnapshot(notes as SidebarEntry[], noteCategories.data || []),
          [Modes.CHECKLISTS]: sidebarSnapshot(checklists as SidebarEntry[], checklistCategories.data || []),
        }
      : {};

  let serveUpdates = true;

  if (isEnvEnabled(stopCheckUpdates) || settings?.notifyNewUpdates === "no") {
    serveUpdates = false;
  }

  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-rwmarkable={settings?.isRwMarkable ? "true" : "false"}
      data-user-theme={viewerTheme || ""}
      {...(isPublicRoute && { [OWNER_THEME_ATTR]: "" })}
      style={
        {
          [ADMIN_BORDER_RADIUS_VAR]: radiusToRem(settings?.borderRadius),
          ...(typeof user?.preferredBorderRadius === "number" && {
            [USER_BORDER_RADIUS_VAR]: radiusToRem(user.preferredBorderRadius),
          }),
          ...(normaliseNoteFontSize(user?.notesFontSize) && {
            [USER_NOTE_FONT_SIZE_VAR]: noteFontSizeToPx(user?.notesFontSize),
          }),
          ...(normaliseNoteLineHeight(user?.notesLineHeight) && {
            [USER_NOTE_LINE_HEIGHT_VAR]: noteLineHeightToCss(user?.notesLineHeight),
          }),
        } as React.CSSProperties
      }
    >
      <head>
        {process.env.NODE_ENV === "development" && <SuppressWarnings />}
        <link
          rel="manifest"
          href="/api/manifest"
          crossOrigin="use-credentials"
        />
        <link rel="icon" href="/app-icons/favicon.ico" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content={appName} />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta
          name={THEME_COLOR_META}
          content={getThemeBackgroundColor(
            serverThemeId(settings?.isRwMarkable, viewerTheme),
          )}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: themeInitScript(inlineJson(customThemes["custom-themes"])),
          }}
        />
      </head>
      <body className={`jotty-body`}>
        <NextIntlClientProvider messages={messages}>
          <AppModeProvider
            isDemoMode={settings?.isDemo || false}
            isRwMarkable={settings?.isRwMarkable || false}
            user={user}
            appVersion={appVersion.data || ""}
            pathname={pathname || ""}
            initialSettings={settings}
            usersPublicData={users}
            library={libraryStatsOf(notes, checklists)}
            tagsIndex={
              settings?.editor?.enableTags === false ? undefined : buildTagsIndex(notes, checklists)
            }
            sidebar={sidebar}
            allSharedItems={allSharedItems}
            userSharedItems={userSharedItems}
            globalSharing={globalSharing}
            availableLocales={availableLocales}
          >
            <WebSocketProvider>
              <KonamiProvider>
                <ThemeProvider customThemes={customThemes["custom-themes"]}>
                  <EmojiProvider>
                    <NavigationGuardProvider>
                      <ToastProvider>
                        <ShortcutProvider
                          user={user}
                          noteCategories={noteCategories.data || []}
                          checklistCategories={checklistCategories.data || []}
                        >
                          <div className="min-h-[100dvh] bg-background text-foreground transition-colors jotty-page">
                            <DynamicFavicon />
                            {children}

                            {!pathname?.includes("/public") && (
                              <InstallPrompt />
                            )}

                            {user && !isPublicRoute && <ThemeStudio />}

                            {serveUpdates && !pathname?.includes("/public") && (
                              <UpdatePrompt />
                            )}
                          </div>
                        </ShortcutProvider>
                      </ToastProvider>
                    </NavigationGuardProvider>
                  </EmojiProvider>
                </ThemeProvider>
              </KonamiProvider>
            </WebSocketProvider>
          </AppModeProvider>
        </NextIntlClientProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
