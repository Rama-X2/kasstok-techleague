import { NextResponse } from "next/server";
import { resetDatabaseToSeed } from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST() {
  const db = await resetDatabaseToSeed();
  return NextResponse.json({ db });
}
