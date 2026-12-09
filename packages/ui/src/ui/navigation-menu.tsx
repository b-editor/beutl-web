import * as React from "react";
import {
  NavigationMenu as NavigationMenuPrimitive,
  NavigationMenuContent as NavigationMenuContentPrimitive,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList as NavigationMenuListPrimitive,
  NavigationMenuTrigger as NavigationMenuTriggerPrimitive,
} from "@ui-sdk/react/navigation-menu";
import { cva } from "class-variance-authority";
import { ChevronDown } from "lucide-react";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

function NavigationMenu({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof NavigationMenuPrimitive>>) {
  return (
    <NavigationMenuPrimitive
      className={cn(
        "relative z-10 flex max-w-max flex-1 items-center justify-center",
        className,
      )}
      {...props}
    />
  );
}

function NavigationMenuList({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof NavigationMenuListPrimitive>>) {
  return (
    <NavigationMenuListPrimitive
      className={cn(
        "group flex flex-1 list-none items-center justify-center gap-1",
        className,
      )}
      {...props}
    />
  );
}

const navigationMenuTriggerStyle = cva(
  "group inline-flex h-10 w-max items-center justify-center rounded-md bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus:outline-hidden disabled:pointer-events-none disabled:opacity-50 data-current:bg-accent/50 data-open:bg-accent/50",
);

function NavigationMenuTrigger({
  className,
  children,
  ...props
}: StyledPartProps<
  React.ComponentProps<typeof NavigationMenuTriggerPrimitive>
>) {
  return (
    <NavigationMenuTriggerPrimitive
      className={cn(navigationMenuTriggerStyle(), "group", className)}
      {...props}
    >
      {children}{" "}
      <ChevronDown
        className="relative top-[1px] ml-1 h-3 w-3 transition duration-200 group-data-open:rotate-180"
        aria-hidden="true"
      />
    </NavigationMenuTriggerPrimitive>
  );
}

// Without a viewport, each panel opens as its own popup under its trigger.
function NavigationMenuContent({
  className,
  sideOffset = 6,
  ...props
}: StyledPartProps<
  React.ComponentProps<typeof NavigationMenuContentPrimitive>
>) {
  return (
    <NavigationMenuContentPrimitive
      sideOffset={sideOffset}
      className={cn(
        "origin-(--transform-origin) overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-lg transition-[opacity,scale] duration-200 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

export {
  navigationMenuTriggerStyle,
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuContent,
  NavigationMenuTrigger,
  NavigationMenuLink,
};
