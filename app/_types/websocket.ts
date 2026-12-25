export interface WsEvent {
  type: "checklist" | "note" | "category" | "settings" | "sharing" | "notification" | "relations" | "attachments";
  action: "created" | "updated" | "deleted";
  entityId?: string;
  username: string;
  recipient?: string;
  connectionId?: string;
}

export type QuietWsEvent = Omit<WsEvent, "username" | "connectionId">;

declare global {
  var __jottyBroadcast: ((event: QuietWsEvent) => void) | undefined;
  var __jottyHasConnectedClients: (() => boolean) | undefined;
  var __jottyPendingMfaEvicted: boolean | undefined;
  var __jottyWsStarted: boolean | undefined;
  var __jottyRelationsStarted: boolean | undefined;
  var __jottyReminderScanStarted: boolean | undefined;
  var __jottyHeardBells: Map<string, Map<string, Map<string, boolean>>> | undefined;
  var __jottyExportSweepStarted: boolean | undefined;
  var __jottyHeldNamesStarted: boolean | undefined;
  var __jottyHeldExports: Set<string> | undefined;
  var __jottyStampsConnections: boolean | undefined;
  var __jottyDoorsteps: Map<string, import("@/app/_server/actions/auth/doorstep").Doorstep> | undefined;
  var __jottyGhosts: Map<string, import("@/app/_server/actions/auth/ghosts").Haunting> | undefined;
}
