"use client";
/** The account inbox belongs to the authenticated workspace, outside project routing. */
import Inbox from "@/features/inbox/Inbox";

/** Resolve the current filter inside the same workspace shell as other destinations. */
export default function InboxPage() {
  return <Inbox />;
}
