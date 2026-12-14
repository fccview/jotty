import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export const isImeComposing = (
  event: ReactKeyboardEvent | KeyboardEvent
): boolean => {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return native.isComposing || native.keyCode === 229;
};
