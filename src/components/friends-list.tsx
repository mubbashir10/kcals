"use client";

import { ChevronRight, UserMinus } from "lucide-react";

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { removeFriend } from "@/app/actions/friends";
import type { FriendSummary } from "@/lib/friends";
import { useSave } from "@/lib/use-save";

export function FriendsList({ friends }: { friends: FriendSummary[] }) {
  if (friends.length === 0) {
    return (
      <Card className="rounded-2xl border-dashed border-border/60 bg-card/40 px-6 py-10 text-center shadow-none">
        <p className="text-sm text-muted-foreground">No friends yet.</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Invite someone above — they’ll show up here once they accept.
        </p>
      </Card>
    );
  }

  return (
    <Card className="divide-y divide-border/60 rounded-2xl border-border/60 p-0 shadow-card">
      {friends.map((f) => (
        <FriendRow key={f.id} friend={f} />
      ))}
    </Card>
  );
}

function FriendRow({ friend }: { friend: FriendSummary }) {
  const [pending, save] = useSave();
  const name = friend.name ?? friend.email;
  const initial =
    friend.name?.trim()[0]?.toUpperCase() ??
    friend.email.trim()[0]?.toUpperCase() ??
    "?";

  const subtitle = !friend.hasProfile
    ? "Hasn't finished setup"
    : friend.goalKcal
      ? `${friend.consumedKcal.toLocaleString()} / ${friend.goalKcal.toLocaleString()} kcal today`
      : `${friend.consumedKcal.toLocaleString()} kcal today`;

  function remove() {
    if (!confirm(`Remove ${name} from friends?`)) return;
    save(() => removeFriend(friend.id));
  }

  // The button sits beside the link, not inside it: nested, neither a keyboard
  // nor a screen reader can tell the two apart.
  return (
    <div className="flex items-center transition-colors hover:bg-accent/30">
      <AppLink
        href={`/friends/${friend.id}`}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
      >
        <Avatar className="h-9 w-9">
          {friend.image && (
            <AvatarImage src={friend.image} alt="" referrerPolicy="no-referrer" />
          )}
          <AvatarFallback className="bg-muted text-sm font-semibold">
            {initial}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {name}
          </div>
          <div className="truncate text-[11px] text-muted-foreground tabular-nums">
            {subtitle}
          </div>
        </div>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </AppLink>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={remove}
        disabled={pending}
        aria-label={`Remove ${name} from friends`}
        className="mx-3 shrink-0"
      >
        <UserMinus className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
