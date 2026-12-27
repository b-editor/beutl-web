"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useTranslation } from "@beutl/ui/i18n-client";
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
import { RAW } from "./file-kind";
import { MoveDialog } from "./move-dialog";
import { NameDialog } from "./name-dialog";
import type { StorageFile, StorageFolder } from "./types";

export type DeleteFilesPrompt = { files: StorageFile[]; skipped: number };
export type RenameTarget =
  | { kind: "file"; file: StorageFile }
  | { kind: "folder"; folder: StorageFolder };
export type MoveTarget =
  | { kind: "files"; files: StorageFile[] }
  | { kind: "folder"; folder: StorageFolder };
export type FolderDeleteCounts = { folderId: string; folders: number; files: number };

export function StorageListDialogs({
  lang,
  folders,
  currentFolderId,
  deleting,
  confirmDelete,
  onCloseConfirmDelete,
  onConfirmDelete,
  confirmDeleteFolder,
  folderDeleteCounts,
  onCloseConfirmDeleteFolder,
  onConfirmDeleteFolder,
  renameTarget,
  onCloseRename,
  onRenameSubmit,
  newFolderOpen,
  onNewFolderOpenChange,
  onCreateFolderSubmit,
  moveTarget,
  onCloseMove,
  parentOf,
  subtreeIds,
  onMoveSubmit,
}: {
  lang: string;
  folders: StorageFolder[];
  currentFolderId: string | null;
  deleting: boolean;
  confirmDelete: DeleteFilesPrompt | null;
  onCloseConfirmDelete: () => void;
  onConfirmDelete: () => void;
  confirmDeleteFolder: StorageFolder | null;
  folderDeleteCounts: FolderDeleteCounts | null;
  onCloseConfirmDeleteFolder: () => void;
  onConfirmDeleteFolder: () => void;
  renameTarget: RenameTarget | null;
  onCloseRename: () => void;
  onRenameSubmit: (name: string) => Promise<boolean>;
  newFolderOpen: boolean;
  onNewFolderOpenChange: (open: boolean) => void;
  onCreateFolderSubmit: (name: string) => Promise<boolean>;
  moveTarget: MoveTarget | null;
  onCloseMove: () => void;
  parentOf: (folder: StorageFolder) => string | null;
  subtreeIds: (folderId: string) => Set<string>;
  onMoveSubmit: (targetId: string | null) => Promise<boolean>;
}) {
  const { t } = useTranslation(lang);

  return (
    <>
      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) onCloseConfirmDelete();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("storage:deleteTitle", { count: confirmDelete?.files.length ?? 1 })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete?.files.length === 1
                ? t("storage:deleteConfirmation", {
                    name: confirmDelete.files[0].name,
                    ...RAW,
                  })
                : t("storage:deleteConfirmationMany", {
                    count: confirmDelete?.files.length ?? 0,
                  })}
              {confirmDelete && confirmDelete.skipped > 0 && (
                <> {t("storage:deleteSkipsDedicated", { count: confirmDelete.skipped })}</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(event) => {
                // Keep the dialog open until the server has answered, so a
                // failure is shown in context rather than after it closed.
                event.preventDefault();
                onConfirmDelete();
              }}
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden />
              )}
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmDeleteFolder !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) onCloseConfirmDeleteFolder();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("storage:deleteFolderTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDeleteFolder &&
                (folderDeleteCounts?.folderId === confirmDeleteFolder.id
                  ? t("storage:deleteFolderConfirmation", {
                      name: confirmDeleteFolder.name,
                      folders: folderDeleteCounts.folders,
                      files: folderDeleteCounts.files,
                      ...RAW,
                    })
                  : t("storage:countingFolderContents"))}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                onConfirmDeleteFolder();
              }}
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden />
              )}
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <NameDialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) onCloseRename();
        }}
        lang={lang}
        title={t("storage:renameTitle")}
        description={
          renameTarget?.kind === "file"
            ? t("storage:renameDescription")
            : t("storage:newFolderDescription")
        }
        label={renameTarget?.kind === "folder" ? t("storage:folderName") : t("storage:newName")}
        initialName={
          renameTarget?.kind === "file" ? renameTarget.file.name : (renameTarget?.folder.name ?? "")
        }
        submitLabel={t("save")}
        selectStem={renameTarget?.kind === "file"}
        invalidMessage={
          renameTarget?.kind === "folder"
            ? t("storage:invalidFolderName")
            : t("storage:invalidFileName")
        }
        onSubmit={onRenameSubmit}
      />

      <NameDialog
        open={newFolderOpen}
        onOpenChange={onNewFolderOpenChange}
        lang={lang}
        title={t("storage:newFolder")}
        description={t("storage:newFolderDescription")}
        label={t("storage:folderName")}
        initialName={t("storage:untitledFolder")}
        submitLabel={t("storage:create")}
        allowUnchanged
        invalidMessage={t("storage:invalidFolderName")}
        onSubmit={onCreateFolderSubmit}
      />

      <MoveDialog
        open={moveTarget !== null}
        onOpenChange={(open) => {
          if (!open) onCloseMove();
        }}
        lang={lang}
        folders={folders}
        currentFolderId={
          moveTarget?.kind === "folder" ? parentOf(moveTarget.folder) : currentFolderId
        }
        disabledFolderIds={
          moveTarget?.kind === "folder" ? subtreeIds(moveTarget.folder.id) : new Set()
        }
        title={t("storage:moveTitle")}
        onMove={onMoveSubmit}
      />
    </>
  );
}
