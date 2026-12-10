import * as React from "react";
import {
  Toast as ToastPrimitive,
  ToastClose as ToastClosePrimitive,
  ToastDescription as ToastDescriptionPrimitive,
  ToastRegion as ToastRegionPrimitive,
  ToastTitle as ToastTitlePrimitive,
} from "@ui-sdk/react/toast";
import { X } from "lucide-react";

import { cn } from "@beutl/core";
import type { StringClassName, StyledPartProps } from "../lib/props";

// A stack in the bottom corner: the newest toast in front, the ones behind it
// peeking out until the pointer or focus expands the stack. The region and the
// toasts carry the sizes and offsets as CSS variables.
function ToastRegion({
  className,
  ...props
}: StringClassName<React.ComponentProps<typeof ToastRegionPrimitive>>) {
  return (
    <ToastRegionPrimitive
      className={cn(
        "fixed inset-auto right-4 bottom-4 m-0 h-(--toast-front-height) w-[calc(100%-2rem)] max-w-[388px] overflow-visible border-0 bg-transparent p-0 data-expanded:h-[calc(var(--toast-stack-height)+(var(--toast-count)-1)*12px)]",
        className,
      )}
      {...props}
    />
  );
}

function Toast({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof ToastPrimitive>>) {
  return (
    <ToastPrimitive
      className={cn(
        "group absolute inset-x-0 bottom-0 z-[calc(100-var(--toast-index))] flex h-(--toast-height) w-full items-center justify-between gap-4 overflow-hidden rounded-md border bg-background p-6 pr-8 text-foreground shadow-lg select-none [--y:calc(var(--toast-index)*-12px)] [scale:calc(1-var(--toast-index)*0.05)] [translate:var(--toast-swipe-x,0px)_calc(var(--y)+var(--toast-swipe-y,0px))] transition-[translate,scale,opacity,height] duration-400",
        "data-[type=error]:border-destructive data-[type=error]:bg-destructive data-[type=error]:text-destructive-foreground",
        "[&:not([data-front],[data-expanded])]:h-(--toast-front-height) data-expanded:[--y:calc(-1*(var(--toast-offset)+var(--toast-index)*12px))] data-expanded:[scale:1]",
        "data-starting-style:transition-none data-starting-style:data-front:[--y:100%] [&:is([data-starting-style]:not([data-front]),[data-ending-style])]:opacity-0 data-swiping:transition-none motion-reduce:transition-[opacity]",
        className,
      )}
      {...props}
    />
  );
}

function ToastTitle({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof ToastTitlePrimitive>>) {
  return (
    <ToastTitlePrimitive
      className={cn("text-sm font-semibold", className)}
      {...props}
    />
  );
}

function ToastDescription({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof ToastDescriptionPrimitive>>) {
  return (
    <ToastDescriptionPrimitive
      className={cn("text-sm opacity-90", className)}
      {...props}
    />
  );
}

function ToastClose({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof ToastClosePrimitive>>) {
  return (
    <ToastClosePrimitive
      aria-label="Close"
      className={cn(
        "absolute right-2 top-2 rounded-md p-1 text-foreground/50 opacity-0 transition-opacity hover:text-foreground focus:opacity-100 focus:outline-hidden focus:ring-2 group-hover:opacity-100 group-data-[type=error]:text-red-300 hover:group-data-[type=error]:text-red-50 focus:group-data-[type=error]:ring-red-400 focus:group-data-[type=error]:ring-offset-red-600",
        className,
      )}
      {...props}
    >
      <X className="h-4 w-4" aria-hidden="true" />
    </ToastClosePrimitive>
  );
}

export { ToastRegion, Toast, ToastTitle, ToastDescription, ToastClose };
