import type { QuietWsEvent, WsEvent } from "@/app/_types";
import { idTail } from "@/app/_utils/ws-audience";

const _hushed = ({ username, entityId, ...event }: Omit<WsEvent, "connectionId">): QuietWsEvent => ({
  ...event,
  ...(entityId && { entityId: idTail(entityId) }),
});

export async function broadcast(event: Omit<WsEvent, "connectionId">): Promise<void> {
  if (!globalThis.__jottyBroadcast) {
    console.warn("[ws] broadcast called but __jottyBroadcast not set");
    return;
  }
  try {
    globalThis.__jottyBroadcast(_hushed(event));
  } catch (error) {
    console.error("[ws] broadcast failed:", error);
  }
}
