import * as React from "react";
import {
  Progress as ProgressPrimitive,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

function Progress({
  className,
  value,
  ...props
}: StyledPartProps<React.ComponentProps<typeof ProgressPrimitive>>) {
  return (
    <ProgressPrimitive
      value={value ?? null}
      className={cn(
        "relative h-4 w-full overflow-hidden rounded-full bg-secondary",
        className,
      )}
      {...props}
    >
      <ProgressTrack className="h-full w-full">
        <ProgressIndicator className="h-full bg-primary transition-[width]" />
      </ProgressTrack>
    </ProgressPrimitive>
  );
}

export { Progress };
