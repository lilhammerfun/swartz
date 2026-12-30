"use client";
/** Use the same exported URL for public visitors, members and restored sign-in links. */
import Community from "@/features/community/Community";

/** The workspace layout omits the authenticated frame for anonymous community readers. */
export default function CommunityPage() {
  return <Community />;
}
