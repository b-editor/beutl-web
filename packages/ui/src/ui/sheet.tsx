import * as React from "react";
import {
  Dialog as Sheet,
  DialogBackdrop as SheetBackdropPrimitive,
  DialogClose as SheetClose,
  DialogContent as SheetContentPrimitive,
  DialogDescription as SheetDescriptionPrimitive,
  DialogTitle as SheetTitlePrimitive,
  DialogTrigger as SheetTrigger,
} from "@ui-sdk/react/dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";

// A side panel is a modal dialog pinned to one edge, so it shares the dialog's
// focus, Escape and outside-press handling.
function SheetBackdrop({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SheetBackdropPrimitive>>) {
  return (
    <SheetBackdropPrimitive
      className={cn(
        "fixed inset-0 m-0 bg-black/80 transition-opacity duration-500 data-ending-style:duration-300 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

const sheetVariants = cva(
  "fixed m-0 gap-4 bg-background p-6 text-foreground shadow-lg transition-[translate] duration-500 ease-in-out data-ending-style:duration-300 motion-reduce:transition-none",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 bottom-auto h-auto w-full max-w-none border-b data-starting-style:-translate-y-full data-ending-style:-translate-y-full",
        bottom:
          "inset-x-0 top-auto bottom-0 h-auto w-full max-w-none border-t data-starting-style:translate-y-full data-ending-style:translate-y-full",
        left: "inset-y-0 left-0 right-auto h-full max-h-none w-3/4 border-r data-starting-style:-translate-x-full data-ending-style:-translate-x-full sm:max-w-sm",
        right:
          "inset-y-0 left-auto right-0 h-full max-h-none w-3/4 border-l data-starting-style:translate-x-full data-ending-style:translate-x-full sm:max-w-sm",
      },
    },
    defaultVariants: {
      side: "right",
    },
  },
);

function SheetContent({
  side = "right",
  className,
  children,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SheetContentPrimitive>> &
  VariantProps<typeof sheetVariants>) {
  return (
    <>
      <SheetBackdrop />
      <SheetContentPrimitive
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        {children}
        <SheetClose
          aria-label="Close"
          className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </SheetClose>
      </SheetContentPrimitive>
    </>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col space-y-2 text-center sm:text-left",
        className,
      )}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
        className,
      )}
      {...props}
    />
  );
}

function SheetTitle({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SheetTitlePrimitive>>) {
  return (
    <SheetTitlePrimitive
      className={cn("text-lg font-semibold text-foreground", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof SheetDescriptionPrimitive>>) {
  return (
    <SheetDescriptionPrimitive
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetBackdrop,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
