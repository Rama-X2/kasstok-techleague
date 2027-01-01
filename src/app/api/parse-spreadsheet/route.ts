import { NextRequest, NextResponse } from "next/server";
import { parseUploadedSpreadsheetToCsv } from "@/lib/office-export";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  PayloadTooLargeError,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_MULTIPART_BODY_BYTES = 3.5 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_MULTIPART_BODY_BYTES) {
        throw new PayloadTooLargeError(
          "Ukuran berkas melebihi batas maksimal 3 MB."
        );
      }
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new ValidationError(
        "Berkas Excel (.xlsx) atau CSV tidak ditemukan."
      );
    }

    if (file.size === 0) {
      throw new ValidationError("Berkas yang diunggah kosong.");
    }

    if (file.size > MAX_FILE_BYTES) {
      throw new PayloadTooLargeError(
        "Ukuran berkas melebihi batas maksimal 3 MB."
      );
    }

    const safeFileName = file.name.replace(/[\r\n\0]/g, "").slice(0, 120);
    const lower = safeFileName.toLowerCase();
    if (
      !lower.endsWith(".xlsx") &&
      !lower.endsWith(".csv") &&
      !lower.endsWith(".txt")
    ) {
      throw new ValidationError(
        "Format berkas tidak didukung. Gunakan file Microsoft Excel (.xlsx) atau CSV (.csv)."
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_FILE_BYTES) {
      throw new PayloadTooLargeError(
        "Ukuran berkas melebihi batas maksimal 3 MB."
      );
    }

    const parsed = await parseUploadedSpreadsheetToCsv(
      Buffer.from(arrayBuffer),
      safeFileName
    );

    const res = NextResponse.json({
      fileName: safeFileName,
      ...parsed,
    });
    return attachSessionResponseHeaders(res, req, session);
  } catch (err) {
    const mapped = toSafeErrorPayload(err);
    const res = NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: mapped.headers,
    });
    return attachSessionResponseHeaders(res, req, session);
  }
}
