/** Render a consistent local avatar from the display label supplied by the caller. */
import { createAvatar } from "@dicebear/core";
import * as initials from "@dicebear/initials";
import { useMemo } from "react";
import { Avatar, AvatarImage } from "@/components/ui/avatar";

/** Use only the public byline or project label. No external image lookup is needed. */
export function InitialAvatar({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const src = useMemo(
    () =>
      createAvatar(initials, {
        seed: name,
        chars: 1,
        backgroundColor: ["d58b33", "4779ba", "258470", "97549b", "ba5963"],
        fontWeight: 600,
      }).toDataUri(),
    [name],
  );
  return (
    <Avatar aria-hidden="true" className={className}>
      <AvatarImage src={src} alt="" />
    </Avatar>
  );
}
