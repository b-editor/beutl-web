"use client";

import { type DragEvent, useSyncExternalStore } from "react";
import type { StorageListSortField } from "@beutl/core";
import type { StorageFolder } from "./types";

const VIEW_STORAGE_KEY = "beutl.storage.view";
// Internal drag payload type. OS file drops carry "Files" instead, so the two
// never get confused.
export const DRAG_TYPE = "application/x-beutl-storage";

export type ViewMode = "grid" | "list";
export type SortField = StorageListSortField;
export type DragPayload = { files: string[]; folders: string[] };
export type UploadStatus = {
  name: string;
  index: number;
  total: number;
  progress: number;
};

const viewListeners = new Set<() => void>();
let fallbackView: ViewMode = "grid";
let storageWriteFailed = false;

export function subscribeView(onChange: () => void) {
  viewListeners.add(onChange);
  return () => {
    viewListeners.delete(onChange);
  };
}

export function readStoredView(): ViewMode {
  if (storageWriteFailed) return fallbackView;
  try {
    const value = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return value === "grid" || value === "list" ? value : "grid";
  } catch {
    // A blocked store only loses persistence, not in-memory view switching.
    return fallbackView;
  }
}

export function storeView(view: ViewMode): void {
  fallbackView = view;
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
    storageWriteFailed = false;
  } catch {
    // A blocked store only loses persistence, not in-memory view switching.
    storageWriteFailed = true;
  }
  for (const listener of viewListeners) listener();
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

// Clicks on controls inside a row or card belong to the control, not to the
// selection.
export function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("a, button, input, textarea, select, [role='menuitem'], [role='checkbox']") !==
      null
  );
}

export function hasOsFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

export function hasInternalDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(DRAG_TYPE);
}

export function readDrag(event: DragEvent): DragPayload | null {
  try {
    const parsed: unknown = JSON.parse(event.dataTransfer.getData(DRAG_TYPE));
    if (typeof parsed !== "object" || parsed === null) return null;
    const { files, folders } = parsed as Record<string, unknown>;
    if (!Array.isArray(files) || !Array.isArray(folders)) return null;
    const strings = (list: unknown[]) =>
      list.filter((value): value is string => typeof value === "string");
    return { files: strings(files), folders: strings(folders) };
  } catch {
    // A drop from outside this page carries no payload of ours.
    return null;
  }
}

export function byName(left: StorageFolder, right: StorageFolder): number {
  return left.name.localeCompare(right.name);
}
