import * as React from "react";
import {
  AlertDialog,
  AlertDialogBackdrop as AlertDialogBackdropPrimitive,
  AlertDialogClose,
  AlertDialogContent as AlertDialogContentPrimitive,
  AlertDialogDescription as AlertDialogDescriptionPrimitive,
  AlertDialogTitle as AlertDialogTitlePrimitive,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";

import { cn } from "@beutl/core";
import type { StyledPartProps } from "../lib/props";
import { buttonVariants } from "./button";

function AlertDialogBackdrop({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AlertDialogBackdropPrimitive>>) {
  return (
    <AlertDialogBackdropPrimitive
      className={cn(
        "fixed inset-0 m-0 bg-black/50 transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogContent({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AlertDialogContentPrimitive>>) {
  return (
    <>
      <AlertDialogBackdrop />
      <AlertDialogContentPrimitive
        className={cn(
          "fixed inset-0 m-auto grid h-fit max-h-[calc(100%-2rem)] w-full max-w-[calc(100%-2rem)] gap-4 overflow-y-auto rounded-lg border bg-background p-6 text-foreground shadow-lg transition-[opacity,scale] duration-200 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none sm:max-w-lg",
          className,
        )}
        {...props}
      />
    </>
  );
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AlertDialogTitlePrimitive>>) {
  return (
    <AlertDialogTitlePrimitive
      className={cn("text-lg font-semibold", className)}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: StyledPartProps<
  React.ComponentProps<typeof AlertDialogDescriptionPrimitive>
>) {
  return (
    <AlertDialogDescriptionPrimitive
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

// Both answers are Close parts: the agreeing one reports "confirm" as the
// dialog's return value, and either closes it after its own onClick runs.
function AlertDialogAction({
  className,
  value = "confirm",
  ...props
}: StyledPartProps<React.ComponentProps<typeof AlertDialogClose>>) {
  return (
    <AlertDialogClose
      value={value}
      className={cn(buttonVariants(), className)}
      {...props}
    />
  );
}

function AlertDialogCancel({
  className,
  ...props
}: StyledPartProps<React.ComponentProps<typeof AlertDialogClose>>) {
  return (
    <AlertDialogClose
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    />
  );
}

export {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
};
