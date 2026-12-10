// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement, useState } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@beutl/ui/ui/alert-dialog";

// The storage, repository, API key and admin package screens confirm a
// deletion this way: the action prevents the default close, runs the request,
// and closes the dialog itself only once the request succeeds, so a failure is
// shown while the dialog is still open and the user can retry.
function ConfirmDeletion({ request }: { request: () => Promise<boolean> }) {
  const [open, setOpen] = useState(true);
  const [failed, setFailed] = useState(false);
  return createElement(
    AlertDialog,
    { open, onOpenChange: setOpen },
    createElement(
      AlertDialogContent,
      null,
      createElement(
        AlertDialogHeader,
        null,
        createElement(AlertDialogTitle, null, "Delete the file?"),
        createElement(
          AlertDialogDescription,
          null,
          failed ? "Deletion failed" : "This cannot be undone",
        ),
      ),
      createElement(
        AlertDialogFooter,
        null,
        createElement(AlertDialogCancel, null, "Cancel"),
        createElement(
          AlertDialogAction,
          {
            onClick: (event: { preventDefault(): void }) => {
              event.preventDefault();
              void request().then((ok) => (ok ? setOpen(false) : setFailed(true)));
            },
          },
          "Delete",
        ),
      ),
    ),
  );
}

describe("AlertDialogAction", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  // Without the browser's top layer, happy-dom gets the dialog in document.body.
  const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
  const isOpen = () => dialog()?.hasAttribute("data-open") ?? false;
  const deleteButton = () =>
    [...dialog()!.querySelectorAll("button")].find((button) => button.textContent === "Delete")!;

  it("stays open with the failure shown when the request fails, so it can be retried", async () => {
    const request = vi.fn(async () => false);
    await act(() => root.render(createElement(ConfirmDeletion, { request })));
    expect(isOpen()).toBe(true);

    await act(async () => deleteButton().click());

    expect(request).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(true);
    expect(dialog()!.textContent).toContain("Deletion failed");

    await act(async () => deleteButton().click());
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("closes once the request succeeds", async () => {
    const request = vi.fn(async () => true);
    await act(() => root.render(createElement(ConfirmDeletion, { request })));

    await act(async () => deleteButton().click());

    expect(request).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);
  });
});
