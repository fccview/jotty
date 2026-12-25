import { NextRequest } from "next/server";

const UI_BODY_LIMIT = 5 * 1024 * 1024;

export const readCapped = async (
  request: NextRequest,
  limit: number,
  tooLarge: () => Error,
): Promise<string> => {
  if (Number(request.headers.get("content-length")) > limit) throw tooLarge();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(chunk.value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
};

export const readUiBody = async (request: NextRequest) => {
  try {
    return JSON.parse(await readCapped(request, UI_BODY_LIMIT, () => new Error("UI request body too large")));
  } catch (error) {
    console.warn("Unreadable UI request:", error);
    return null;
  }
};
