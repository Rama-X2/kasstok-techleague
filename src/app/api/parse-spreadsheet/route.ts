import { NextRequest, NextResponse } from "next/server";
import { parseUploadedSpreadsheetToCsv } from "@/lib/office-export";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 3 * 1024 * 1024; // 3 MB

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Berkas Excel (.xlsx) atau CSV tidak ditemukan." },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "Ukuran berkas melebihi batas maksimal 3 MB." },
        { status: 400 }
      );
    }

    const lower = file.name.toLowerCase();
    if (
      !lower.endsWith(".xlsx") &&
      !lower.endsWith(".csv") &&
      !lower.endsWith(".txt")
    ) {
      return NextResponse.json(
        {
          error:
            "Format berkas tidak didukung. Gunakan file Microsoft Excel (.xlsx) atau CSV (.csv).",
        },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const parsed = await parseUploadedSpreadsheetToCsv(
      Buffer.from(arrayBuffer),
      file.name
    );

    return NextResponse.json({
      fileName: file.name,
      ...parsed,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal membaca berkas Excel / CSV.",
      },
      { status: 400 }
    );
  }
}
