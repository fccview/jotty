import { NextRequest, NextResponse } from "next/server";
import { SecondBrainOps } from "@/app/_consts/ui-api";
import { isSecondBrainCategoryType } from "@/app/_consts/second-brain";
import { getCurrentUser } from "@/app/_server/actions/users";
import { byType, find, health } from "@/app/_server/actions/second-brain/service";

export const dynamic = "force-dynamic";

const NOT_SIGNED_IN = "Not authenticated";

export const POST = async (request: NextRequest) => {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ success: false, error: "Invalid Second Brain request" }, { status: 400 });
  }

  const user = await getCurrentUser();
  if (!user?.username) {
    return NextResponse.json({ success: false, error: NOT_SIGNED_IN }, { status: 401 });
  }

  try {
    switch (body.op) {
      case SecondBrainOps.FIND: {
        if (typeof body.query !== "string") {
          return NextResponse.json({ success: false, error: "A query is required" }, { status: 400 });
        }
        return NextResponse.json({ success: true, data: await find(user, body.query) });
      }
      case SecondBrainOps.HEALTH: {
        if (body.scope !== "second-brain" && body.scope !== "all") {
          return NextResponse.json({ success: false, error: "Invalid health scope" }, { status: 400 });
        }
        return NextResponse.json({ success: true, data: await health(user, body.scope) });
      }
      case SecondBrainOps.BY_TYPE: {
        if (!isSecondBrainCategoryType(body.type)) {
          return NextResponse.json({ success: false, error: "Invalid note type" }, { status: 400 });
        }
        return NextResponse.json({ success: true, data: await byType(user, body.type) });
      }
      default:
        return NextResponse.json({ success: false, error: "Unknown Second Brain request" }, { status: 400 });
    }
  } catch (error) {
    console.error("Second Brain UI lookup failed:", error);
    return NextResponse.json({ success: false, error: "Second Brain request failed" }, { status: 500 });
  }
};
