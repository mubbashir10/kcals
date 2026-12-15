// Client-side only.

// Long edge, in pixels. Small print on a pack stays readable at this size.
const MAX_EDGE = 1600;

/**
 * Re-encode a photo as a JPEG of a few hundred KB. A phone photo can be over
 * the 4.5 MB Vercel accepts in a request body, and re-encoding also turns a
 * HEIC into something every reader takes and drops the photo's location.
 *
 * Throws when the browser can't open the file as an image.
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    // An <img> rather than createImageBitmap: it applies the photo's EXIF
    // rotation in every browser.
    const img = new Image();
    img.src = url;
    await img.decode();

    const scale = Math.min(
      1,
      MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight)
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas context");
    // JPEG has no transparency; without this a transparent PNG turns black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Encode failed"))),
        "image/jpeg",
        0.85
      )
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
