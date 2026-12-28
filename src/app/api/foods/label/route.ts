// "Scan a label": a photo in, a draft for the custom-food form out. Nothing
// is saved here — the user checks the figures and saves them from the form.
//
// The body is the image itself. A route handler rather than a Server Action
// because actions cap their body at 1 MB, and the client wants to be able to
// abort a read when the dialog closes.

import {
  aiLimitReached,
  apiUserId,
  privateJson,
  signedOut,
} from "@/lib/api-route";
import { readLabel } from "@/lib/ai-label";
import { takeQuota } from "@/lib/quota";

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

export async function POST(req: Request) {
  const userId = await apiUserId();
  if (!userId) return signedOut();

  // Checked before the body is read: the client sends a small JPEG.
  const mediaType = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!PHOTO_TYPES.has(mediaType)) {
    return privateJson({ error: "Send a photo." }, 400);
  }
  const tooBig = () => privateJson({ error: "That photo is too big." }, 413);
  if (Number(req.headers.get("content-length")) > MAX_PHOTO_BYTES) return tooBig();
  const image = new Uint8Array(await req.arrayBuffer());
  if (image.length === 0) return privateJson({ error: "Send a photo." }, 400);
  if (image.length > MAX_PHOTO_BYTES) return tooBig();

  if (!(await takeQuota(userId, "ai"))) return aiLimitReached();

  try {
    const draft = await readLabel(image, mediaType, req.signal);
    if (!draft) {
      return privateJson(
        {
          error:
            "Couldn't find a nutrition label in that photo. Get closer, with the whole table in view.",
        },
        422
      );
    }
    return privateJson({ draft });
  } catch (err) {
    console.error("[foods/label] failed", err);
    return privateJson(
      { error: "Couldn't read the label. Please try again." },
      502
    );
  }
}
