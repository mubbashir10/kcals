"use client";

import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createMeal } from "@/app/actions/meals";
import { dashedPill } from "@/lib/pill";
import { useSave } from "@/lib/use-save";

export function NewMealButton({
  suggestedName,
  dayKey = null,
}: {
  suggestedName: string;
  /** Day to create the meal on. `null`/omitted means today. */
  dayKey?: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={dashedPill()}
      >
        <UtensilsCrossed className="h-3.5 w-3.5" />
        New meal
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-2xl sm:max-w-sm">
          {/* Mounted only while the dialog is open, so the name starts empty. */}
          <NewMealForm
            suggestedName={suggestedName}
            dayKey={dayKey}
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewMealForm({
  suggestedName,
  dayKey,
  onDone,
}: {
  suggestedName: string;
  dayKey: string | null;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [pending, save] = useSave();

  function onCreate() {
    // Enter reaches this without the button's disabled state, and every call
    // creates a meal.
    if (pending) return;
    save(() => createMeal(name, dayKey), { onSuccess: onDone });
  }

  return (
    <>
      <DialogTitle className="text-base font-semibold">
        Start a new meal
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        Give it a name, or leave blank to use the default.
      </DialogDescription>

      <div className="mt-4 space-y-4">
        <div className="space-y-2">
          <Label
            htmlFor="new-meal-name"
            className="text-xs font-medium text-muted-foreground"
          >
            Name
          </Label>
          <Input
            id="new-meal-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={suggestedName}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onCreate();
              }
            }}
          />
        </div>

        <div className="flex gap-2">
          <DialogClose
            render={
              <Button variant="ghost" className="flex-1 rounded-full" />
            }
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onCreate}
            disabled={pending}
            className="flex-1 rounded-full"
          >
            {pending ? "Creating…" : "Create"}
          </Button>
        </div>
      </div>
    </>
  );
}
