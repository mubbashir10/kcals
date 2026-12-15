// "Scan a label": a photo in, a draft for the custom-food form out. Nothing
// is saved here — the user checks the figures and saves them from the form.
//
// The body is the image itself. A route handler rather than a Server Action
// because actions cap their body at 1 MB, and the client wants to be able to
// abort a read when the dialog closes.

import { NextResponse } from "next/server";

import { readLabel } from "@/lib/ai-label";
import { requireUserId } from "@/lib/session";

export async function POST(req: Request) {
  await requireUserId();

  const mediaType = req.headers.get("content-type") ?? "";
  const image = new Uint8Array(await req.arrayBuffer());
  if (!mediaType.startsWith("image/") || image.length === 0) {
    return NextResponse.json({ error: "Send a photo." }, { status: 400 });
  }

  try {
    const draft = await readLabel(image, mediaType);
    if (!draft) {
      return NextResponse.json(
        {
          error:
            "Couldn't find a nutrition label in that photo. Get closer, with the whole table in view.",
        },
        { status: 422 }
      );
    }
    return NextResponse.json({ draft });
  } catch (err) {
    console.error("[foods/label] failed", err);
    return NextResponse.json(
      { error: "Couldn't read the label. Please try again." },
      { status: 502 }
    );
  }
}
