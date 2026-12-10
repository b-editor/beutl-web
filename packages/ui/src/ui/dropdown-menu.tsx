import * as React from "react";
import {
  Menu as DropdownMenu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup as DropdownMenuGroup,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup as DropdownMenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub as DropdownMenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger as DropdownMenuTrigger,
} from "@ui-sdk/react/menu";
import { Check, ChevronRight, Circle } from "lucide-react";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

// Shared with the context menu, which uses the same parts.
const menuContentClassName =
  "min-w-[8rem] max-h-(--available-height) origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none";

const menuItemClassName =
  "relative flex cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-hidden transition-colors data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50";

const menuIndicatorItemClassName =
  "relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-hidden transition-colors data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50";

function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuContent>>) {
  return (
    <MenuContent
      sideOffset={sideOffset}
      className={cn(menuContentClassName, className)}
      {...props}
    />
  );
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuSubTrigger>> & {
  inset?: boolean;
}) {
  return (
    <MenuSubTrigger
      className={cn(
        "flex cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-hidden data-highlighted:bg-accent data-open:bg-accent",
        inset && "pl-8",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto h-4 w-4" aria-hidden="true" />
    </MenuSubTrigger>
  );
}

function DropdownMenuSubContent({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuSubContent>>) {
  return (
    <MenuSubContent
      className={cn(menuContentClassName, "shadow-lg", className)}
      {...props}
    />
  );
}

// ui-sdk runs onSelect for a pointer or keyboard selection. Enter and Space
// dispatch no click on an ordinary item, so an onClick handler would never run
// from the keyboard; leaving onClick out of the props makes that a type error.
function DropdownMenuItem({
  className,
  inset,
  ...props
}: StyledPartProps<Omit<React.ComponentProps<typeof MenuItem>, "onClick">> & {
  inset?: boolean;
}) {
  return (
    <MenuItem
      className={cn(menuItemClassName, inset && "pl-8", className)}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuCheckboxItem>>) {
  return (
    <MenuCheckboxItem
      className={cn(menuIndicatorItemClassName, className)}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <MenuItemIndicator>
          <Check className="h-4 w-4" />
        </MenuItemIndicator>
      </span>
      {children}
    </MenuCheckboxItem>
  );
}

// ui-sdk keeps the menu open after a radio choice by default. Close it, as
// Radix did, unless the caller passes closeOnSelect={false}.
function DropdownMenuRadioItem({
  className,
  children,
  closeOnSelect = true,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuRadioItem>>) {
  return (
    <MenuRadioItem
      className={cn(menuIndicatorItemClassName, className)}
      closeOnSelect={closeOnSelect}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <MenuItemIndicator>
          <Circle className="h-2 w-2 fill-current" />
        </MenuItemIndicator>
      </span>
      {children}
    </MenuRadioItem>
  );
}

// A heading inside the content. ui-sdk's group label names a MenuGroup, and
// these headings stand on their own, so this stays a plain element.
function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<"div"> & {
  inset?: boolean;
}) {
  return (
    <div
      className={cn(
        "px-2 py-1.5 text-sm font-semibold",
        inset && "pl-8",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuSeparator>>) {
  return (
    <MenuSeparator
      className={cn("-mx-1 my-1 h-px bg-muted", className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("ml-auto text-xs tracking-widest opacity-60", className)}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
  menuContentClassName,
};
