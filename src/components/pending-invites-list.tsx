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
  acceptFriendInvite,
  declineFriendInvite,
} from "@/app/actions/friends";
import { toast } from "@/lib/toast";
import { useSave } from "@/lib/use-save";

export type IncomingInvite = {
  id: number;
  token: string;
  inviterName: string | null;
  inviterEmail: string;
  inviterImage: string | null;
};

/** Accept/decline for one invite, shared with the home-page banner. */
export function useInviteResponse(invite: { id: number; token: string }) {
  const [pending, save] = useSave();
  return {
    pending,
    accept: () =>
      save(async () => {
        // An invite that expired or was cancelled comes back as a refusal, not
        // an error, so it has to be said here or the tap looks ignored.
        const res = await acceptFriendInvite(invite.token);
        if (!res.ok) toast(res.error, "error");
      }),
    decline: () => save(() => declineFriendInvite(invite.id)),
  };
}

export function PendingInvitesList({ invites }: { invites: IncomingInvite[] }) {
  if (invites.length === 0) return null;
  return (
    <Card className="divide-y divide-border/60 rounded-2xl border-border/60 p-0 shadow-card">
      {invites.map((inv) => (
        <Row key={inv.id} invite={inv} />
      ))}
    </Card>
  );
}

function Row({ invite }: { invite: IncomingInvite }) {
  const { pending, accept, decline } = useInviteResponse(invite);
  const name = invite.inviterName ?? invite.inviterEmail;
  const initial =
    invite.inviterName?.trim()[0]?.toUpperCase() ??
    invite.inviterEmail.trim()[0]?.toUpperCase() ??
    "?";

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Avatar className="h-8 w-8">
        {invite.inviterImage && (
          <AvatarImage src={invite.inviterImage} alt="" referrerPolicy="no-referrer" />
        )}
        <AvatarFallback className="bg-muted text-xs font-semibold">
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
        variant="ghost"
        size="icon-sm"
        onClick={accept}
        disabled={pending}
        aria-label={`Accept the invite from ${name}`}
        className="bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25 dark:text-emerald-400"
      >
        <Check className="h-3.5 w-3.5" />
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
    </div>
  );
}
