"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, ImageIcon, Loader2 } from "lucide-react";

import type { CustomFoodInput } from "@/app/actions/custom-foods";
import { CustomFoodForm } from "@/components/custom-food-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CustomFoodDraft } from "@/lib/custom-food";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { cn } from "@/lib/utils";

// Photo of a nutrition label → figures read by AI → the custom-food form to
// check them in. Nothing is saved until the user saves that form.

type Step =
  | { kind: "pick"; error?: string }
  | { kind: "reading" }
  | { kind: "review"; draft: CustomFoodDraft };

export function ScanLabelDialog({
  open,
  onOpenChange,
  initialName,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Used when the photo doesn't show the product's name, as the back of a
   *  pack often doesn't. */
  initialName?: string;
  onSaved: (id: number, saved: CustomFoodInput) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-2xl sm:max-w-md">
        {/* The content unmounts when the dialog closes, which is what drops
            the photo and aborts a read still in flight. */}
        <ScanLabelSteps initialName={initialName} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  );
}

function ScanLabelSteps({
  initialName,
  onSaved,
}: {
  initialName?: string;
  onSaved: (id: number, saved: CustomFoodInput) => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoLarge, setPhotoLarge] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const read = useRef<AbortController | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Each step replaces the controls of the one before, focused button and all.
  const kind = step.kind;
  const shownKind = useRef(kind);
  useEffect(() => {
    if (shownKind.current === kind) return;
    shownKind.current = kind;
    titleRef.current?.focus();
  }, [kind]);

  useEffect(() => () => read.current?.abort(), []);
  useEffect(() => {
    if (photoUrl) return () => URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);

  async function scan(file: File) {
    const { signal } = (read.current = new AbortController());
    setPhotoUrl(null);
    setPhotoLarge(false);
    setStep({ kind: "reading" });

    let photo: Blob;
    try {
      photo = await shrinkPhoto(file);
    } catch (err) {
      if (signal.aborted) return;
      console.error(err);
      setStep({ kind: "pick", error: "Couldn't open that photo. Try another." });
      return;
    }
    if (signal.aborted) return;
    setPhotoUrl(URL.createObjectURL(photo));

    try {
      const res = await fetch("/api/foods/label", {
        method: "POST",
        body: photo,
        signal,
      });
      const json: { draft?: CustomFoodDraft; error?: string } =
        await res.json();
      setStep(
        json.draft
          ? { kind: "review", draft: json.draft }
          : { kind: "pick", error: json.error ?? "Couldn't read the label." }
      );
    } catch (err) {
      if (signal.aborted) return;
      console.error(err);
      setStep({
        kind: "pick",
        error: "Couldn't read the label. Please try again.",
      });
    }
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Clear it, or picking the same photo again wouldn't fire a change.
    e.target.value = "";
    if (file) void scan(file);
  }

  const reviewing = step.kind === "review";

  return (
    <>
      <DialogTitle
        ref={titleRef}
        tabIndex={-1}
        className="text-base font-semibold outline-none"
      >
        {reviewing ? "Check the numbers" : "Scan a label"}
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        {reviewing
          ? "AI read these from your photo, so compare them with the label. The food you save is visible to everyone."
          : "Photograph the nutrition table and AI fills in the numbers. You check them before anything is saved."}
      </DialogDescription>

      {photoUrl && (
        <button
          type="button"
          onClick={() => setPhotoLarge((v) => !v)}
          aria-label={photoLarge ? "Shrink photo" : "Enlarge photo"}
          className="relative overflow-hidden rounded-xl bg-muted/40"
        >
          {/* A local blob, so there is nothing for next/image to optimize. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photoUrl}
            alt="The label you scanned"
            className={cn(
              "w-full object-contain",
              !photoLarge && "max-h-56",
              step.kind === "reading" && "opacity-50"
            )}
          />
        </button>
      )}

      {step.kind === "reading" && (
        <p
          role="status"
          className="flex items-center justify-center gap-2 py-2 text-sm text-muted-foreground"
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Reading the label…
        </p>
      )}

      {step.kind === "pick" && (
        <>
          {step.error && (
            <p role="alert" className="text-xs text-destructive">
              {step.error}
            </p>
          )}
          <div className="flex flex-col gap-2">
            {/* `capture` only does anything on a phone or tablet; with a mouse
                this would be a second button opening the same file picker. */}
            <Button
              size="lg"
              onClick={() => cameraRef.current?.click()}
              className="hidden rounded-full pointer-coarse:inline-flex"
            >
              <Camera className="h-4 w-4" />
              Take a photo
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => libraryRef.current?.click()}
              className="rounded-full"
            >
              <ImageIcon className="h-4 w-4" />
              Choose a photo
            </Button>
          </div>
          {/* The Android app opens its camera only for exactly "image/*" with
              `capture` set (Capacitor's BridgeWebChromeClient). */}
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={onFile}
            className="hidden"
          />
          <input
            ref={libraryRef}
            type="file"
            accept="image/*"
            onChange={onFile}
            className="hidden"
          />
        </>
      )}

      {step.kind === "review" && (
        <>
          <button
            type="button"
            onClick={() => {
              setPhotoUrl(null);
              setStep({ kind: "pick" });
            }}
            className="justify-self-center text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Use a different photo
          </button>
          {step.draft.basis === "perServing" &&
            step.draft.servingSizeG == null && (
              <p className="text-xs text-muted-foreground">
                The label doesn&rsquo;t say what a serving weighs, so fill in
                the serving size yourself.
              </p>
            )}
          <CustomFoodForm
            draft={step.draft}
            initialName={initialName}
            saveLabel="Save and add"
            onSaved={onSaved}
          />
        </>
      )}
    </>
  );
}
