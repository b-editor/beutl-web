import * as React from "react";
import {
  Tooltip as TooltipPrimitive,
  TooltipContent as TooltipContentPrimitive,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

// Tooltips open at once, as the Radix provider's delay of 0 did. ui-sdk needs no
// provider: a tooltip opened right after another one skips its delay anyway.
function Tooltip({
  delay = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive>) {
  return <TooltipPrimitive delay={delay} {...props} />;
}

function TooltipContent({
  className,
  sideOffset = 4,
  ...props
}: StyledPartProps<React.ComponentProps<typeof TooltipContentPrimitive>>) {
  return (
    <TooltipContentPrimitive
      sideOffset={sideOffset}
      className={cn(
        // 他のオーバーレイ (popover / dropdown-menu / select) と同じ popover 面に
        // 揃える。shadcn 既定の bg-foreground による反転配色と枠なしの矢印は使わない。
        "w-fit origin-(--transform-origin) rounded-md border bg-popover px-3 py-1.5 text-xs text-balance text-popover-foreground shadow-md transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-instant:transition-none motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

export { Tooltip, TooltipTrigger, TooltipContent };
