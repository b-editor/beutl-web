import {
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  type LucideProps,
} from "lucide-react";
import type { FileKind } from "@beutl/core";

export function FileKindIcon({ kind, ...props }: { kind: FileKind } & LucideProps) {
  switch (kind) {
    case "image":
      return <FileImage {...props} />;
    case "video":
      return <FileVideo {...props} />;
    case "audio":
      return <FileAudio {...props} />;
    case "document":
      return <FileText {...props} />;
    case "archive":
      return <FileArchive {...props} />;
    case "other":
      return <FileIcon {...props} />;
  }
}
