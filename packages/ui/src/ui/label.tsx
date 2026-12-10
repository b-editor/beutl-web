import * as React from "react";
import { Label as LabelPrimitive } from "@ui-sdk/react/label";
import { cva } from "class-variance-authority";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

const labelVariants = cva(
  "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 peer-data-disabled:cursor-not-allowed peer-data-disabled:opacity-70",
);

function Label({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof LabelPrimitive>>) {
  return (
    <LabelPrimitive className={cn(labelVariants(), className)} {...props} />
  );
}

export { Label };
