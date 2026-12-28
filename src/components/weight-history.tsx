"use client";

import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSave } from "@/lib/use-save";
import { cn, parseFiniteNumber, round1 } from "@/lib/utils";
import {
  displayWeight,
  formatWeightDelta,
  kgToLb,
  lbToKg,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  type Units,
} from "@/lib/bmr";
import { nudgeMeasurementSync } from "@/lib/native";
import { formatRelativeDateInTz, formatTimeInTz } from "@/lib/clock";
import {
  deleteWeightLog,
  updateWeightLog,
} from "@/app/actions/weight";

export type WeightHistoryEntry = {
  id: number;
  weightKg: number;
  loggedAt: string;
};

export function WeightHistory({
  entries,
  units,
  timezone,
}: {
  entries: WeightHistoryEntry[];
  units: Units;
  timezone: string;
}) {
  const [editing, setEditing] = useState<WeightHistoryEntry | null>(null);
  const [deleting, setDeleting] = useState<WeightHistoryEntry | null>(null);

  if (entries.length === 0) {
    return (
      <Card className="rounded-2xl border-dashed border-border/60 bg-card/40 px-6 py-10 text-center shadow-none">
        <p className="text-sm text-muted-foreground">No weigh-ins yet.</p>
      </Card>
    );
  }

  // Compute change vs previous entry (sorted descending by date,
  // so "previous" is the next item in the array)
  const deltas = entries.map((e, i) => {
    const next = entries[i + 1];
    return next ? e.weightKg - next.weightKg : null;
  });

  return (
    <>
      <Card className="overflow-hidden rounded-2xl border-border/60 p-0 shadow-card">
        <ul className="divide-y divide-border/60">
          {entries.map((entry, i) => (
            <WeightHistoryRow
              key={entry.id}
              entry={entry}
              delta={deltas[i]}
              units={units}
              timezone={timezone}
              onEdit={() => setEditing(entry)}
              onDelete={() => setDeleting(entry)}
            />
          ))}
        </ul>
      </Card>

      <EditWeightDialog
        entry={editing}
        units={units}
        timezone={timezone}
        onClose={() => setEditing(null)}
      />
      <DeleteWeightDialog
        entry={deleting}
        units={units}
        timezone={timezone}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

function WeightHistoryRow({
  entry,
  delta,
  units,
  timezone,
  onEdit,
  onDelete,
}: {
  entry: WeightHistoryEntry;
  delta: number | null;
  units: Units;
  timezone: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const value = units === "imperial" ? kgToLb(entry.weightKg) : entry.weightKg;
  const unit = units === "imperial" ? "lb" : "kg";
  const dateStr = formatRelativeDateInTz(new Date(entry.loggedAt), timezone);
  const timeStr = formatTimeInTz(entry.loggedAt, timezone);
  const change = delta != null ? formatWeightDelta(delta, units) : null;

  return (
    <li className="group flex items-center gap-3 pr-5 transition-colors hover:bg-accent/40">
      {/* Edit and Delete are siblings: a button inside a button isn't reachable
          from a keyboard or a screen reader. */}
      <button
        type="button"
        onClick={onEdit}
        aria-haspopup="dialog"
        className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 pl-5 text-left outline-none focus-visible:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-sm font-medium">{dateStr}</span>
            <Pencil className="h-3 w-3 shrink-0 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground" />
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
            {timeStr}
          </span>
        </span>

        <span className="text-right">
          <span className="block text-sm font-semibold tabular-nums">
            {round1(value).toFixed(1)}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              {unit}
            </span>
          </span>
          {change && change.direction !== "flat" && (
            <span
              className={cn(
                "block text-[10px] font-medium tabular-nums",
                change.direction === "down" ? "text-success" : "text-destructive"
              )}
            >
              {change.signed}
            </span>
          )}
        </span>
      </button>

      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete weigh-in, ${dateStr} ${timeStr}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

function DeleteWeightDialog({
  entry,
  units,
  timezone,
  onClose,
}: {
  entry: WeightHistoryEntry | null;
  units: Units;
  timezone: string;
  onClose: () => void;
}) {
  const [pending, save] = useSave();

  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        {entry && (
          <>
            <DialogTitle className="text-base font-semibold">
              Delete this weigh-in?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {displayWeight(entry.weightKg, units).value}{" "}
              {displayWeight(entry.weightKg, units).unit},{" "}
              {formatEntryDate(entry, timezone)}
            </DialogDescription>
            <div className="mt-4 flex gap-2">
              <DialogClose
                render={
                  <Button variant="ghost" className="flex-1 rounded-full" />
                }
              >
                Cancel
              </DialogClose>
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  save(() => deleteWeightLog(entry.id), {
                    onSuccess: () => {
                      nudgeMeasurementSync();
                      onClose();
                    },
                    success: "Weigh-in deleted",
                    error: "Couldn't delete. Check your connection and try again.",
                  })
                }
                className="flex-1 rounded-full"
              >
                {pending ? "Deleting…" : "Delete"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function formatEntryDate(entry: WeightHistoryEntry, timezone: string): string {
  return new Date(entry.loggedAt).toLocaleString("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function EditWeightDialog({
  entry,
  units,
  timezone,
  onClose,
}: {
  entry: WeightHistoryEntry | null;
  units: Units;
  timezone: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        {entry && (
          <EditWeightForm
            key={`${entry.id}:${units}`}
            entry={entry}
            units={units}
            timezone={timezone}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditWeightForm({
  entry,
  units,
  timezone,
  onClose,
}: {
  entry: WeightHistoryEntry;
  units: Units;
  timezone: string;
  onClose: () => void;
}) {
  const shown = String(
    round1(units === "imperial" ? kgToLb(entry.weightKg) : entry.weightKg)
  );
  const [value, setValue] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const [savePending, save] = useSave();
  const [deletePending, remove] = useSave();

  function onSave() {
    setError(null);
    // Untouched: the field shows a rounded figure, so saving it would shift the
    // stored one.
    if (value === shown) {
      onClose();
      return;
    }
    const num = parseFiniteNumber(value);
    if (num == null || num <= 0) {
      setError("Please enter a valid weight.");
      return;
    }
    const kg = units === "imperial" ? lbToKg(num) : num;
    if (kg < WEIGHT_MIN_KG || kg > WEIGHT_MAX_KG) {
      setError("Please enter a weight between 30–300 kg (67–661 lb).");
      return;
    }
    save(() => updateWeightLog(entry.id, kg), {
      onSuccess: () => {
        nudgeMeasurementSync();
        onClose();
      },
      onError: () => setError("Couldn't save. Try again."),
    });
  }

  function onDelete() {
    setError(null);
    remove(() => deleteWeightLog(entry.id), {
      onSuccess: () => {
        nudgeMeasurementSync();
        onClose();
      },
      success: "Weigh-in deleted",
      onError: () => setError("Couldn't delete. Try again."),
    });
  }

  return (
    <>
      <DialogTitle className="text-base font-semibold">
        Edit weigh-in
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        {formatEntryDate(entry, timezone)}
      </DialogDescription>

      <div className="mt-4 space-y-4">
        <div className="space-y-2">
          <Label
            htmlFor="edit-weight"
            className="text-xs font-medium text-muted-foreground"
          >
            Weight
          </Label>
          <div className="relative">
            <Input
              id="edit-weight"
              autoFocus
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="pr-12 text-lg"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onSave();
                }
              }}
            />
            <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
              {units === "metric" ? "kg" : "lb"}
            </span>
          </div>
        </div>

        {error && (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            onClick={onDelete}
            disabled={deletePending || savePending}
            className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            {deletePending ? "Deleting…" : "Delete"}
          </Button>
          <div className="flex-1" />
          <DialogClose
            render={<Button variant="ghost" className="rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onSave}
            disabled={savePending || deletePending}
            className="rounded-full"
          >
            {savePending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </>
  );
}
