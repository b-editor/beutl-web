"use client";

import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "./toast";

// Renders the toasts that toast() from use-toast queues. The title and
// description parts show the text of each toast's data.
export function Toaster() {
  return (
    <ToastRegion side="bottom" align="end" maxVisible={3}>
      {() => (
        <Toast>
          <div className="grid gap-1">
            <ToastTitle />
            <ToastDescription />
          </div>
          <ToastClose />
        </Toast>
      )}
    </ToastRegion>
  );
}
