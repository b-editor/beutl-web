import * as React from "react";
import {
  Avatar as AvatarPrimitive,
  AvatarFallback as AvatarFallbackPrimitive,
  AvatarImage as AvatarImagePrimitive,
} from "@ui-sdk/react/avatar";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

function Avatar({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AvatarPrimitive>>) {
  return (
    <AvatarPrimitive
      className={cn(
        "relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full",
        className,
      )}
      {...props}
    />
  );
}

function AvatarImage({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AvatarImagePrimitive>>) {
  return (
    <AvatarImagePrimitive
      className={cn("aspect-square h-full w-full", className)}
      {...props}
    />
  );
}

function AvatarFallback({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AvatarFallbackPrimitive>>) {
  return (
    <AvatarFallbackPrimitive
      className={cn(
        "flex h-full w-full items-center justify-center rounded-full bg-muted",
        className,
      )}
      {...props}
    />
  );
}

export { Avatar, AvatarImage, AvatarFallback };
