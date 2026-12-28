"use client";

import { Check, X } from "lucide-react";

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  useInviteResponse,
  type IncomingInvite,
} from "@/components/pending-invites-list";

// A single-invite version of PendingInvitesList styled as a top-of-home
// banner. The home page renders one per pending invite.
export function IncomingInviteBanner({
  invite,
}: {
  invite: IncomingInvite;
}) {
  const { pending, accept, decline } = useInviteResponse(invite);
  const name = invite.inviterName ?? invite.inviterEmail;

  const initial =
    invite.inviterName?.trim()[0]?.toUpperCase() ??
    invite.inviterEmail.trim()[0]?.toUpperCase() ??
    "?";

  return (
    <Card className="flex items-center gap-3 rounded-2xl border-primary/30 bg-accent/60 px-4 py-3 shadow-card">
      <Avatar className="h-9 w-9 ring-1 ring-primary/30">
        {invite.inviterImage && (
          <AvatarImage src={invite.inviterImage} alt="" referrerPolicy="no-referrer" />
        )}
        <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
          {initial}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">
          {name}
        </div>
        <div className="text-[11px] text-muted-foreground">
          wants to share calories, macros, meals and recipes, both ways
        </div>
      </div>
      <Button
        type="button"
        size="sm"
        onClick={accept}
        disabled={pending}
      >
        <Check className="h-3.5 w-3.5" />
        Accept
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={decline}
        disabled={pending}
        aria-label={`Decline the invite from ${name}`}
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </Card>
  );
}
