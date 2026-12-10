import { auth } from "@/lib/better-auth";
import { fromThisSite, readJsonWithLimit, unauthorizedResponse } from "@/lib/internal-request";
import { cancelUpload, finishUpload } from "@/lib/storage-upload-server";
import {
  MAX_INTERNAL_STORAGE_FINISH_BODY_BYTES,
  STORAGE_MULTIPART_MAX_PARTS,
  STORAGE_UPLOAD_ETAG_MAX_LENGTH,
} from "@beutl/core";

// The bucket's own ceiling on parts is the most any upload can have.
const MAX_PART_COUNT = STORAGE_MULTIPART_MAX_PARTS;
const MAX_ETAG_LENGTH = STORAGE_UPLOAD_ETAG_MAX_LENGTH;
// A completion names every part, so the body limit is sized from the part
// count. It is the same constant the Worker's outer body guard applies, so
// what the route can read is what the Worker lets through.
const MAX_CONTROL_BODY_BYTES = MAX_INTERNAL_STORAGE_FINISH_BODY_BYTES;

// Finishing an upload, or giving it up.
//
// POST joins the parts into the file; DELETE throws them away. An upload that
// is neither finished nor given up keeps its parts, and their storage, which is
// why the browser says which one happened and a sweep settles the rest.

export async function POST(
  request: Request,
  props: RouteContext<"/api/internal/storage/uploads/[id]">,
): Promise<Response> {
  if (!fromThisSite(request)) return unauthorizedResponse();

  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user?.id;
  if (!userId) return unauthorizedResponse();

  const parsed = await readJsonWithLimit(request, MAX_CONTROL_BODY_BYTES);
  if (!parsed.ok) {
    return Response.json({ error_code: "invalidRequestBody" }, { status: 400 });
  }

  const parts = (parsed.value as { parts?: unknown })?.parts;
  if (
    !Array.isArray(parts) ||
    parts.length === 0 ||
    // The largest file cut into parts is what an upload can ever have; a
    // longer list describes an upload that could not exist.
    parts.length > MAX_PART_COUNT ||
    !parts.every(
      (part) =>
        typeof part === "object" &&
        part !== null &&
        Number.isSafeInteger((part as { partNumber?: unknown }).partNumber) &&
        typeof (part as { etag?: unknown }).etag === "string" &&
        (part as { etag: string }).etag.length <= MAX_ETAG_LENGTH,
    )
  ) {
    return Response.json({ error_code: "invalidRequestBody" }, { status: 400 });
  }

  const { id } = await props.params;
  const outcome = await finishUpload({
    userId,
    uploadId: id,
    parts: parts as { partNumber: number; etag: string }[],
  });
  if (!outcome.ok) {
    return Response.json(
      { error_code: outcome.reason },
      {
        status:
          outcome.reason === "uploadNotFound"
            ? 404
            : outcome.reason === "insufficientStorageSpace"
              ? 409
              : 400,
      },
    );
  }

  return Response.json({
    id: outcome.file.id,
    name: outcome.file.name,
    size: Number(outcome.file.size),
  });
}

export async function DELETE(
  request: Request,
  props: RouteContext<"/api/internal/storage/uploads/[id]">,
): Promise<Response> {
  if (!fromThisSite(request)) return unauthorizedResponse();

  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user?.id;
  if (!userId) return unauthorizedResponse();

  const { id } = await props.params;
  // 片付いたときだけ 204。まだ残っているとき（バケットが中止を受け付けなかった）
  // と、そんなものは無いとき（開始のほうがまだ書き込み中かもしれない）は、その
  // まま手を引かれると一日ぶんの枠が残るので、呼び出し側にもう一度来てもらう。
  const outcome = await cancelUpload({ userId, uploadId: id });
  return new Response(null, {
    status: outcome === "cancelled" ? 204 : outcome === "pending" ? 503 : 404,
  });
}
