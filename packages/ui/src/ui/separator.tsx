import * as React from "react";
import { Separator as SeparatorPrimitive } from "@ui-sdk/react/separator";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

function Separator({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SeparatorPrimitive>>) {
  return (
    <SeparatorPrimitive
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "shrink-0 bg-border",
        orientation === "horizontal" ? "h-[1px] w-full" : "h-full w-[1px]",
        className,
      )}
      {...props}
    />
  );
}

export { Separator };
