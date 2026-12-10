"use client";

import type * as React from "react";
import { toast as toaster } from "@ui-sdk/react/toast";

// The app's toast API, kept from the Radix version: a title, a description and
// an optional destructive look. ui-sdk's queue holds the toasts, and <Toaster />
// renders them.
type ToastOptions = {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: "default" | "destructive";
};

function toToastData({ title, description, variant }: ToastOptions) {
  return {
    title,
    description,
    type: variant === "destructive" ? ("error" as const) : ("default" as const),
  };
}

function toast(options: ToastOptions) {
  const id = toaster(toToastData(options));
  return {
    id,
    dismiss: () => toaster.dismiss(id),
    update: (next: ToastOptions) => toaster.update(id, toToastData(next)),
  };
}

function useToast() {
  return {
    toast,
    dismiss: (toastId?: string) => toaster.dismiss(toastId),
  };
}

export { useToast, toast };
