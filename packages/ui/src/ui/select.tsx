import * as React from "react";
import type { SelectSharedOptions } from "@ui-sdk/core/select";
import {
  Select as SelectPrimitive,
  SelectContent as SelectContentPrimitive,
  SelectGroup,
  SelectGroupLabel as SelectGroupLabelPrimitive,
  SelectItem as SelectItemPrimitive,
  SelectItemIndicator,
  SelectSeparator as SelectSeparatorPrimitive,
  SelectTrigger as SelectTriggerPrimitive,
  SelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

// The app's selects pick one string and always hold one, so the value never
// changes to null, which ui-sdk reports when a select is cleared.
type SelectProps<T extends string> = SelectSharedOptions<T> & {
  value?: T | null;
  defaultValue?: T | null;
  onValueChange?: (value: T) => void;
  children?: React.ReactNode;
};

function Select<T extends string = string>({
  onValueChange,
  ...props
}: SelectProps<T>) {
  return (
    <SelectPrimitive<T>
      {...props}
      onValueChange={
        onValueChange &&
        ((value: T | null) => {
          if (value !== null) onValueChange(value);
        })
      }
    />
  );
}

function SelectTrigger({
  className,
  children,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SelectTriggerPrimitive>>) {
  return (
    <SelectTriggerPrimitive
      className={cn(
        "flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-placeholder:text-muted-foreground [&>span]:line-clamp-1",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
    </SelectTriggerPrimitive>
  );
}

// The list opens below the trigger, at least as wide as it, and scrolls
// within the room the window leaves.
function SelectContent({
  className,
  sideOffset = 4,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SelectContentPrimitive>>) {
  return (
    <SelectContentPrimitive
      sideOffset={sideOffset}
      className={cn(
        "max-h-[min(24rem,var(--available-height))] min-w-[max(8rem,var(--anchor-width))] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

function SelectLabel({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SelectGroupLabelPrimitive>>) {
  return (
    <SelectGroupLabelPrimitive
      className={cn("py-1.5 pl-8 pr-2 text-sm font-semibold", className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  hint,
  label,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SelectItemPrimitive>> & {
  // Shown beside the item in the list but not on the closed trigger, which
  // shows the item's label alone.
  hint?: React.ReactNode;
}) {
  const hasHint = hint !== undefined && hint !== "";
  return (
    <SelectItemPrimitive
      label={label ?? (hasHint && typeof children === "string" ? children : undefined)}
      className={cn(
        "relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-hidden data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectItemIndicator>
          <Check className="h-4 w-4" />
        </SelectItemIndicator>
      </span>
      {children}
      {hasHint && (
        <span className="ml-auto pl-4 text-xs text-muted-foreground">{hint}</span>
      )}
    </SelectItemPrimitive>
  );
}

function SelectSeparator({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SelectSeparatorPrimitive>>) {
  return (
    <SelectSeparatorPrimitive
      className={cn("-mx-1 my-1 h-px bg-muted", className)}
      {...props}
    />
  );
}

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
};
