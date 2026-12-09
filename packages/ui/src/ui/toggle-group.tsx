"use client";

import * as React from "react";
import {
  Toggle as TogglePrimitive,
  ToggleGroup as ToggleGroupPrimitive,
} from "@ui-sdk/react/toggle";
import { type VariantProps } from "class-variance-authority";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";
import { toggleVariants } from "./toggle";

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants>
>({
  size: "default",
  variant: "default",
});

// Every group in the app stands for a required choice, so pressing the
// pressed toggle again keeps it pressed rather than clearing the value.
function ToggleGroup({
  className,
  variant,
  size,
  deselectable = false,
  children,
  ...props
}: StyledPartProps<React.ComponentProps<typeof ToggleGroupPrimitive>> &
  VariantProps<typeof toggleVariants>) {
  return (
    <ToggleGroupPrimitive
      deselectable={deselectable}
      className={cn("flex items-center justify-center gap-1", className)}
      {...props}
    >
      <ToggleGroupContext value={{ variant, size }}>
        {children}
      </ToggleGroupContext>
    </ToggleGroupPrimitive>
  );
}

function ToggleGroupItem({
  className,
  variant,
  size,
  ...props
}: StyledPartProps<React.ComponentProps<typeof TogglePrimitive>> &
  VariantProps<typeof toggleVariants>) {
  const context = React.use(ToggleGroupContext);

  return (
    <TogglePrimitive
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
