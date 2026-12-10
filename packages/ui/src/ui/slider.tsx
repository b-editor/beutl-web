import * as React from "react";
import {
  Slider as SliderPrimitive,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

// One thumb, with the value as a one-number array as the app passes it. The
// thumb's range input takes focus and the name, so the label goes there.
function Slider({
  className,
  "aria-label": label,
  "aria-labelledby": labelledBy,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SliderPrimitive<number[]>>>) {
  return (
    <SliderPrimitive<number[]>
      className={cn(
        "relative flex w-full touch-none select-none items-center data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <SliderControl className="flex h-full w-full items-center">
        <SliderTrack className="relative h-1.5 w-full grow rounded-full bg-secondary">
          <SliderIndicator className="rounded-full bg-primary" />
          <SliderThumb
            aria-label={label}
            aria-labelledby={labelledBy}
            className="block h-4 w-4 rounded-full border border-primary/50 bg-background shadow transition-colors has-[:focus-visible]:outline-none has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring data-disabled:pointer-events-none"
          />
        </SliderTrack>
      </SliderControl>
    </SliderPrimitive>
  );
}

export { Slider };
