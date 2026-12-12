import React from "react";
import { WinterAtmosphere } from "./WinterScene";

/** Reuse the app's existing decorative slots, leaving all work controls in place. */
export const AutumnFriends = React.memo(function AutumnFriends({
  variant = "friends",
  className = "",
}: {
  variant?: "garden" | "friends" | "rabbit" | "acorn" | "moon";
  className?: string;
}) {
  // Six menu buttons now fill three rows. Only the header needs a landscape.
  if (variant === "garden" || className === "autumn-account-friends") return null;

  const title = className === "autumn-title-friends";
  const bunny = title || variant === "acorn" || variant === "rabbit";
  return (
    <>
      {title && <WinterAtmosphere landscape />}
      <span
        aria-hidden="true"
        className={`winter-sprite ${bunny ? "winter-bunny" : "winter-friends"} ${className}`}
      />
    </>
  );
});
