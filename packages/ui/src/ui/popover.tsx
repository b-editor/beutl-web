import * as React from "react";
import {
  Popover,
  PopoverContent as PopoverContentPrimitive,
  PopoverTrigger,
} from "@ui-sdk/react/popover";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: StyledPartProps<React.ComponentProps<typeof PopoverContentPrimitive>>) {
  return (
    <PopoverContentPrimitive
      align={align}
      sideOffset={sideOffset}
      className={cn(
        "w-72 origin-(--transform-origin) rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

export { Popover, PopoverTrigger, PopoverContent };
