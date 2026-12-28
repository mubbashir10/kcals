"use client";

import { LogOut } from "lucide-react";

import { signOutAction } from "@/app/actions/auth";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { unregisterPush } from "@/lib/push-client";
import { useSave } from "@/lib/use-save";

export function SignOutButton() {
  const [pending, save] = useSave();
  return (
    <DropdownMenuItem
      variant="destructive"
      disabled={pending}
      closeOnClick={false}
      onClick={() =>
        save(
          async () => {
            // While we still know which device this is: a shared phone must
            // stop getting this person's notifications.
            await unregisterPush();
            await signOutAction();
          },
          { error: "Couldn't sign out. Check your connection and try again." }
        )
      }
      className="cursor-pointer rounded-lg text-sm"
    >
      <LogOut className="mr-2 h-3.5 w-3.5 opacity-70" />
      {pending ? "Signing out…" : "Sign out"}
    </DropdownMenuItem>
  );
}
