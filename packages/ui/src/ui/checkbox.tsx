import * as React from "react";
import {
  Checkbox as CheckboxPrimitive,
  CheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { Check } from "lucide-react";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

function Checkbox({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof CheckboxPrimitive>>) {
  return (
    <CheckboxPrimitive
      className={cn(
        "peer h-4 w-4 shrink-0 rounded-sm border border-primary ring-offset-background focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-checked:bg-primary data-checked:text-primary-foreground data-indeterminate:bg-primary data-indeterminate:text-primary-foreground",
        className,
      )}
      {...props}
    >
      <CheckboxIndicator className="flex items-center justify-center text-current">
        <Check className="h-4 w-4" />
      </CheckboxIndicator>
    </CheckboxPrimitive>
  );
}

export { Checkbox };
