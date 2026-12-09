import * as React from "react";
import {
  Menu as ContextMenu,
  MenuContent,
  MenuContextTrigger as ContextMenuTrigger,
} from "@ui-sdk/react/menu";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";
import {
  DropdownMenuCheckboxItem as ContextMenuCheckboxItem,
  DropdownMenuGroup as ContextMenuGroup,
  DropdownMenuItem as ContextMenuItem,
  DropdownMenuLabel as ContextMenuLabel,
  DropdownMenuRadioGroup as ContextMenuRadioGroup,
  DropdownMenuRadioItem as ContextMenuRadioItem,
  DropdownMenuSeparator as ContextMenuSeparator,
  DropdownMenuShortcut as ContextMenuShortcut,
  DropdownMenuSub as ContextMenuSub,
  DropdownMenuSubContent as ContextMenuSubContent,
  DropdownMenuSubTrigger as ContextMenuSubTrigger,
  menuContentClassName,
} from "./dropdown-menu";

// A context menu is a ui-sdk Menu opened from an area: a right-click, a long
// press or Shift+F10 on the trigger opens it at the pointer.
function ContextMenuContent({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof MenuContent>>) {
  return (
    <MenuContent className={cn(menuContentClassName, className)} {...props} />
  );
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
};
