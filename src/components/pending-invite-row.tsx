"use client";

import { Check, Copy, Link2, Mail, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cancelFriendInvite } from "@/app/actions/friends";
import { useCopy } from "@/lib/use-copy";
import { useSave } from "@/lib/use-save";

export function PendingInviteRow({
  id,
  token,
  email,
  createdAt,
}: {
  id: number;
  token: string;
  email: string | null;
  createdAt: string;
}) {
  const [pending, save] = useSave();
  const [copied, copyText] = useCopy();

  const url =
    typeof window !== "undefined"
      ? `${window.location.origin}/friends/accept/${token}`
      : `/friends/accept/${token}`;
  const which = email ? `the invite to ${email}` : "the share link";

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="grid h-8 w-8 place-items-center rounded-full bg-muted text-muted-foreground">
        {email ? <Mail className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">
          {email ?? "Share link"}
        </div>
        <div className="text-[10px] text-muted-foreground">
          Sent {formatRelative(createdAt)}
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        onClick={() => copyText(url)}
        aria-label={copied ? "Link copied" : `Copy the link for ${which}`}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-success" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={() => save(() => cancelFriendInvite(id))}
        disabled={pending}
        aria-label={`Cancel ${which}`}
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
