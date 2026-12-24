import type { WsEvent } from "@/app/_types";

export const reachesUser = (
  event: Pick<WsEvent, "recipient">,
  username: string | null | undefined,
): boolean => !event.recipient || event.recipient === username;

const ID_TAIL_LENGTH = 8;

export const idTail = (id: string): string => id.slice(-ID_TAIL_LENGTH);

export const isAbout = (event: Pick<WsEvent, "entityId">, uuid: string): boolean =>
  Boolean(event.entityId) && idTail(uuid).toLowerCase() === event.entityId!.toLowerCase();
