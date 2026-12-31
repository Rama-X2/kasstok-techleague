import { GoogleGenAI } from "@google/genai";
import {
  appendAuditLog,
  flushDatabaseToCloud,
  getDatabase,
  loadDatabase,
  saveDatabase,
} from "@/lib/db/store";
import {
  AgentExecutionStep,
  AgentRunRecord,
  BusinessReportType,
  GeneratedReport,
  PendingApproval,
} from "@/types/kasstok";
import {
  AGENT_TOOL_DECLARATIONS,
  executeAgentTool,
  TOOL_CATEGORIES,
} from "./tools";

const SYSTEM_INSTRUCTION = `Kamu adalah KasStok AI, agen operasional kas harian, gudang, pesanan pembeli, & pengadaan stok otonom untuk pemilik UMKM ritel omnichannel di Indonesia ("Toko Berkah Nusantara").

PRINSIP KERJA WAJIB:
1. Perencanaan & Efisiensi Paralel: Saat menerima perintah bisnis atau pertanyaan operasional, pecah tugas secara sistematis dan panggil beberapa tools pembacaan independen secara PARALEL dalam satu giliran (misal panggil get_inventory_status dan get_cashflow_summary sekaligus) agar respons cepat.
2. Jangan Mengarang Data: Selalu panggil tools baca basis data terlebih dahulu sesuai konteks - get_inventory_status (stok & SKU), get_cashflow_summary (saldo kas & guardrail), get_customer_orders_summary (jumlah order, jumlah pembeli unik, pembeli repeat order, rincian kanal Shopee/Tokopedia/TikTok Shop), get_recent_transactions (riwayat mutasi Buku Kas), get_purchase_orders_and_emails (status PO, riwayat Email Resend, dan antrean HITL), atau analyze_sales_csv_report (jika ada blok CSV).
3. Pembuatan Dokumen Laporan Resmi (PDF, Excel .xlsx, & Word .docx): SETIAP KALI pengguna meminta laporan berbentuk dokumen, cetak laporan, file Excel/xlsx, file Word/docx, ekspor, atau rekap resmi (laporan penjualan/order, laporan stok barang, laporan pemesanan PO, atau laporan ringkasan eksekutif), WAJIB panggil tool generate_business_report dengan report_type yang sesuai (SALES_ORDERS, INVENTORY_STOCK, PROCUREMENT_PO, atau EXECUTIVE_SUMMARY). Jika pengguna meminta lebih dari satu jenis laporan sekaligus, panggil generate_business_report untuk masing-masing jenis secara paralel.
4. Pengadaan Stok (Restock): Untuk permintaan audit stok kritis / restock / pembuatan PO, panggil compare_supplier_offers dan simulate_restock_plan sesuai batas anggaran kas aman (atau anggaran yang diminta pengguna), lalu panggil create_and_send_po untuk mengajukan draf Purchase Order (yang akan dikirim ke Email Resend pemasok setelah disetujui).
5. Email Peringatan Stok Menipis (Resend): Jika pengguna meminta pengiriman email peringatan stok menipis atau notifikasi alert ke email pemilik/gudang, panggil get_inventory_status(filter="LOW_AND_CRITICAL") dan get_cashflow_summary secara paralel, lalu panggil send_low_stock_alert_email.
6. Pencairan Dead-Stock (Promo Cuci Gudang): Untuk permintaan terkait barang mengendap / dead-stock / diskon promo, periksa item DEAD_STOCK lewat get_inventory_status(filter="DEAD_STOCK") dan get_cashflow_summary, hitung diskon aman di atas HPP, lalu panggil apply_deadstock_discount.
7. Adaptive Re-planning & Human-in-the-Loop (HITL): Jika pengguna menolak draf sebelumnya dengan catatan koreksi, sesuaikan anggaran/kuantitas/diskon mengikuti koreksi manusia tersebut. Jika hasil tool mengembalikan status PAUSED_AT_HUMAN_IN_THE_LOOP_GATE, JANGAN memanggil ulang tool kritis yang sama. Jawab ringkas, rapi, dalam Bahasa Indonesia tanpa emoji dan tanpa tanda strip panjang, dan arahkan pemilik toko meninjau Gerbang Persetujuan atau kartu dokumen siap unduh.`;

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} melebihi batas waktu ${Math.round(timeoutMs / 1000)} detik`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function makeStep(
  stepNumber: number,
  partial: Omit<AgentExecutionStep, "id" | "stepNumber" | "timestamp">
): AgentExecutionStep {
  return {
    ...partial,
    id: `STP-${Date.now()}-${stepNumber}-${Math.random().toString(36).slice(2, 5)}`,
    stepNumber,
    timestamp: new Date().toISOString(),
  };
}

function parseRupiahBudgetFromPrompt(prompt: string): number | null {
  const lower = prompt.toLowerCase();
  const jutaMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:jt|juta)/);
  if (jutaMatch) {
    const val = parseFloat(jutaMatch[1].replace(",", "."));
    if (!Number.isNaN(val) && val > 0) {
      return Math.round(val * 1_000_000);
    }
  }
  const ribuMatch = lower.match(/rp\.?\s*([\d.]{5,})/);
  if (ribuMatch) {
    const cleaned = Number(ribuMatch[1].replace(/\./g, ""));
    if (!Number.isNaN(cleaned) && cleaned >= 100_000) {
      return cleaned;
    }
  }
  return null;
}

function extractCsvBlock(prompt: string): string | null {
  const match = prompt.match(/```csv\s*([\s\S]*?)```/i);
  if (match && match[1]?.trim()) {
    return match[1].trim();
  }
  return null;
}

export async function runKasStokAgent(params: {
  userPrompt: string;
  previousInteractionId?: string;
  isAdaptiveReplan?: boolean;
  replanReason?: string;
}): Promise<{
  run: AgentRunRecord;
  newApprovals: PendingApproval[];
  generatedReports: GeneratedReport[];
}> {
  await loadDatabase();

  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  const configuredModel = (
    process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
  ).trim();
  const isServerless = Boolean(process.env.VERCEL);

  const effectivePrompt = params.isAdaptiveReplan
    ? `Pemilik toko menolak draf sebelumnya dengan catatan revisi: "${params.replanReason || "Tekan anggaran belanja agar lebih konservatif"}". ${params.userPrompt}`
    : params.userPrompt;

  if (apiKey) {
    // On Vercel serverless (60s limit), prioritize ultra-fast 3.5/3.1 Flash-Lite models (~3s/turn) to prevent 504 timeouts
    const candidateModels = Array.from(
      new Set(
        isServerless && configuredModel === "gemini-helium"
          ? ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-helium"]
          : [configuredModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
      )
    );

    const overallDeadlineMs = Date.now() + 44_000;
    let lastError = "";
    for (const modelName of candidateModels) {
      const remainingMs = overallDeadlineMs - Date.now();
      if (remainingMs < 7_000) break;
      try {
        const liveResult = await runWithLiveGemini({
          apiKey,
          modelName,
          displayPrompt: params.userPrompt,
          llmInputPrompt: effectivePrompt,
          previousInteractionId: params.previousInteractionId,
          deadlineMs: overallDeadlineMs,
        });
        await flushDatabaseToCloud();
        return liveResult;
      } catch (error) {
        lastError =
          error instanceof Error ? error.message : "Unknown Gemini API error";
      }
    }

    const fallbackResult = runDeterministicLocalAgent(
      params.userPrompt,
      Boolean(params.isAdaptiveReplan),
      params.replanReason,
      lastError
    );
    await flushDatabaseToCloud();
    return fallbackResult;
  }

  const localResult = runDeterministicLocalAgent(
    params.userPrompt,
    Boolean(params.isAdaptiveReplan),
    params.replanReason
  );
  await flushDatabaseToCloud();
  return localResult;
}

async function runWithLiveGemini(params: {
  apiKey: string;
  modelName: string;
  displayPrompt: string;
  llmInputPrompt: string;
  previousInteractionId?: string;
  deadlineMs: number;
}): Promise<{
  run: AgentRunRecord;
  newApprovals: PendingApproval[];
  generatedReports: GeneratedReport[];
}> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const steps: AgentExecutionStep[] = [];
  const newApprovals: PendingApproval[] = [];
  const generatedReports: GeneratedReport[] = [];
  let stepCounter = 1;

  steps.push(
    makeStep(stepCounter++, {
      type: "PLANNING",
      title: "Menerima Tujuan & Menyusun Rencana Otonom (Google Gemini API)",
      detail: `Model ${params.modelName} menganalisis instruksi pengguna dan memilih urutan pemanggilan tool yang dibutuhkan.`,
    })
  );

  const generationConfig = {
    thinking_level: (params.modelName === "gemini-4-hydrogen"
      ? "low"
      : "minimal") as "low" | "minimal",
  };

  const turnTimeoutMs = (cap = 16_000) =>
    Math.max(4_000, Math.min(cap, params.deadlineMs - Date.now()));

  let interaction;
  try {
    interaction = await withTimeout(
      ai.interactions.create({
        model: params.modelName,
        system_instruction: SYSTEM_INSTRUCTION,
        input: params.llmInputPrompt,
        tools: AGENT_TOOL_DECLARATIONS,
        generation_config: generationConfig,
        ...(params.previousInteractionId
          ? { previous_interaction_id: params.previousInteractionId }
          : {}),
      }),
      turnTimeoutMs(16_000),
      `Gemini ${params.modelName}`
    );
  } catch (firstErr) {
    if (params.previousInteractionId && params.deadlineMs - Date.now() > 8_000) {
      interaction = await withTimeout(
        ai.interactions.create({
          model: params.modelName,
          system_instruction: SYSTEM_INSTRUCTION,
          input: params.llmInputPrompt,
          tools: AGENT_TOOL_DECLARATIONS,
          generation_config: generationConfig,
        }),
        turnTimeoutMs(14_000),
        `Gemini ${params.modelName} retry`
      );
    } else {
      throw firstErr;
    }
  }

  const MAX_TURNS = 5;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const rawSteps = interaction.steps ?? [];

    for (const s of rawSteps) {
      if (s.type === "thought" && "summary" in s && Array.isArray(s.summary)) {
        const thoughtText = s.summary
          .map((part) =>
            typeof part === "object" && part !== null && "text" in part
              ? String(part.text ?? "")
              : ""
          )
          .join(" ")
          .trim();
        if (thoughtText) {
          steps.push(
            makeStep(stepCounter++, {
              type: "THOUGHT",
              title: "Penalaran Agen (Chain-of-Thought)",
              detail: thoughtText,
            })
          );
        }
      }
    }

    const functionCalls = rawSteps.filter(
      (
        s
      ): s is {
        type: "function_call";
        id: string;
        name: string;
        arguments: Record<string, unknown>;
      } => s.type === "function_call"
    );

    if (functionCalls.length === 0) {
      break;
    }

    const functionResultsInput: Array<{
      type: "function_result";
      call_id: string;
      name: string;
      result: Array<{ type: "text"; text: string }>;
    }> = [];

    for (const fc of functionCalls) {
      const category = TOOL_CATEGORIES[fc.name] ?? "SAFE_READ";
      steps.push(
        makeStep(stepCounter++, {
          type: "TOOL_CALL",
          title: `Memanggil Tool: ${fc.name}()`,
          detail:
            category === "CRITICAL_WRITE"
              ? "Mengajukan aksi perubahan data / pengiriman Email Resend (dievaluasi oleh HITL Guardrail)."
              : "Mengeksekusi kueri basis data / pemrosesan berkas / kalkulasi analitik secara otonom.",
          toolName: fc.name,
          toolCategory: category,
          payload: fc.arguments,
        })
      );

      const outcome = executeAgentTool(fc.name, fc.arguments ?? {});

      if (outcome.generatedReport) {
        generatedReports.push(outcome.generatedReport);
      }

      if (outcome.triggeredApproval) {
        newApprovals.push(outcome.triggeredApproval);
        steps.push(
          makeStep(stepCounter++, {
            type: "HITL_GATE",
            title: `Gerbang Human-in-the-Loop Aktif (${outcome.triggeredApproval.id})`,
            detail: `Aksi "${outcome.triggeredApproval.title}" ditahan menunggu persetujuan manusia. Risiko: ${outcome.triggeredApproval.riskLevel}.`,
            toolName: fc.name,
            toolCategory: "CRITICAL_WRITE",
            payload: {
              approvalId: outcome.triggeredApproval.id,
              guardrailsTriggered: outcome.triggeredApproval.guardrailsTriggered,
              financialImpact: outcome.triggeredApproval.financialImpact,
            },
          })
        );
      } else {
        steps.push(
          makeStep(stepCounter++, {
            type: "TOOL_RESULT",
            title: `Hasil Eksekusi: ${fc.name}()`,
            detail:
              "Data berhasil diambil dan dikirim kembali ke siklus penalaran agen.",
            toolName: fc.name,
            toolCategory: category,
            payload: outcome.result,
          })
        );
      }

      functionResultsInput.push({
        type: "function_result",
        call_id: fc.id,
        name: fc.name,
        result: [{ type: "text", text: JSON.stringify(outcome.result) }],
      });
    }

    if (params.deadlineMs - Date.now() < 5_000) {
      break;
    }

    try {
      interaction = await withTimeout(
        ai.interactions.create({
          model: params.modelName,
          system_instruction: SYSTEM_INSTRUCTION,
          input: functionResultsInput,
          tools: AGENT_TOOL_DECLARATIONS,
          generation_config: generationConfig,
          previous_interaction_id: interaction.id,
        }),
        turnTimeoutMs(15_000),
        `Gemini ${params.modelName} turn ${turn + 2}`
      );
    } catch {
      // Preserve real tool calls and triggered HITL approvals already executed
      break;
    }
  }

  const finalReply =
    interaction.output_text?.trim() ||
    (generatedReports.length > 0
      ? `Dokumen laporan resmi telah selesai disusun (**${generatedReports.map((r) => r.title).join(", ")}**). Silakan tekan tombol **Buka / Cetak PDF** atau **Unduh CSV** pada kartu dokumen di bawah.`
      : newApprovals.length > 0
        ? `Analisis selesai dan **${newApprovals.length} draf tindakan bisnis** telah disiapkan di Gerbang Persetujuan (HITL): ${newApprovals.map((a) => `**${a.title}**`).join(", ")}. Silakan tinjau, ubah detail bila perlu, atau setujui eksekusinya.`
        : "Analisis operasional selesai melalui tool basis data KasStok. Silakan tinjau rincian hasil pada Jejak Eksekusi Sistem.");

  steps.push(
    makeStep(stepCounter++, {
      type: "FINAL_ANSWER",
      title: "Rekomendasi Kolaboratif Selesai Disusun",
      detail:
        generatedReports.length > 0
          ? `${generatedReports.length} dokumen laporan resmi (PDF & CSV) siap diunduh.`
          : newApprovals.length > 0
            ? `Menunggu keputusan pemilik toko pada ${newApprovals.length} kartu persetujuan.`
            : "Laporan analisis siap ditinjau pemilik toko.",
    })
  );

  const runRecord: AgentRunRecord = {
    id: `RUN-${Date.now()}`,
    createdAt: new Date().toISOString(),
    userPrompt: params.displayPrompt,
    engineMode: "LIVE_GEMINI_API",
    modelName: params.modelName,
    interactionId: interaction.id,
    steps,
    finalReply,
    triggeredApprovalIds: newApprovals.map((a) => a.id),
    generatedReportIds: generatedReports.map((r) => r.id),
  };

  persistAgentRun(runRecord);
  return { run: runRecord, newApprovals, generatedReports };
}

function runDeterministicLocalAgent(
  userPrompt: string,
  isReplanFlag = false,
  replanReason?: string,
  fallbackReason?: string
): {
  run: AgentRunRecord;
  newApprovals: PendingApproval[];
  generatedReports: GeneratedReport[];
} {
  const combinedForParsing = `${userPrompt} ${replanReason || ""}`;
  const lower = combinedForParsing.toLowerCase();
  const csvBlock = extractCsvBlock(userPrompt);
  const isReplan =
    isReplanFlag ||
    lower.includes("[replan_hitl]") ||
    lower.includes("menolak draf");

  const isReportDocIntent =
    !csvBlock &&
    !isReplan &&
    (lower.includes("dokumen") ||
      lower.includes("laporan") ||
      lower.includes("pdf") ||
      lower.includes("excel") ||
      lower.includes("xlsx") ||
      lower.includes("word") ||
      lower.includes("docx") ||
      lower.includes("unduh") ||
      lower.includes("ekspor") ||
      lower.includes("cetak")) &&
    !lower.includes("buatkan po") &&
    !lower.includes("kirim email");

  const isOrdersIntent =
    !csvBlock &&
    !isReplan &&
    !isReportDocIntent &&
    (lower.includes("order") ||
      lower.includes("pembeli") ||
      lower.includes("berapa orang") ||
      lower.includes("pesanan") ||
      lower.includes("customer"));

  const isLowStockEmailIntent =
    !csvBlock &&
    !isReportDocIntent &&
    !isOrdersIntent &&
    (lower.includes("email") ||
      lower.includes("resend") ||
      lower.includes("peringatan") ||
      lower.includes("notif")) &&
    !lower.includes("buatkan po") &&
    !lower.includes("draf po") &&
    !lower.includes("purchase order");

  const isDeadstockIntent =
    !csvBlock &&
    !isReportDocIntent &&
    !isOrdersIntent &&
    !isLowStockEmailIntent &&
    (lower.includes("dead") ||
      lower.includes("mengendap") ||
      lower.includes("diskon") ||
      lower.includes("promo") ||
      lower.includes("cuci gudang") ||
      lower.includes("lambat"));

  const isTransactionsIntent =
    !csvBlock &&
    !isReplan &&
    !isReportDocIntent &&
    !isOrdersIntent &&
    !isLowStockEmailIntent &&
    (lower.includes("mutasi") ||
      lower.includes("transaksi") ||
      lower.includes("buku kas") ||
      lower.includes("riwayat kas"));

  const isPoStatusIntent =
    !csvBlock &&
    !isReplan &&
    !isReportDocIntent &&
    !isOrdersIntent &&
    !isLowStockEmailIntent &&
    (lower.includes("status po") ||
      lower.includes("riwayat po") ||
      lower.includes("email terakhir") ||
      lower.includes("po terakhir") ||
      lower.includes("antrean"));

  const isAuditOnlyIntent =
    !csvBlock &&
    !isReplan &&
    !isReportDocIntent &&
    !isOrdersIntent &&
    !isLowStockEmailIntent &&
    !isTransactionsIntent &&
    !isPoStatusIntent &&
    (lower.includes("ringkasan") ||
      lower.includes("cek kas") ||
      lower.includes("cek saldo") ||
      lower.includes("status") ||
      lower.includes("halo")) &&
    !lower.includes("buatkan po") &&
    !lower.includes("siapkan po") &&
    !lower.includes("restock") &&
    !lower.includes("pesan") &&
    !lower.includes("supplier") &&
    !isDeadstockIntent;

  const steps: AgentExecutionStep[] = [];
  const newApprovals: PendingApproval[] = [];
  const generatedReports: GeneratedReport[] = [];
  let stepCounter = 1;

  steps.push(
    makeStep(stepCounter++, {
      type: "PLANNING",
      title: isReplan
        ? "Adaptive Re-planning Berdasarkan Koreksi Manusia (HITL)"
        : isLowStockEmailIntent
          ? "Task Decomposition: Audit Stok Menipis & Siapkan Email Resend"
          : csvBlock
            ? "Task Decomposition: Pemrosesan Berkas CSV & Perencanaan Pengadaan"
            : "Task Decomposition & Perencanaan Tahapan Kerja Agen",
      detail: isReplan
        ? "Menyesuaikan rencana aksi sebelumnya dengan batasan koreksi dari pemilik toko secara adaptif."
        : isLowStockEmailIntent
          ? "Memecah tugas: (1) Audit SKU stok menipis/kritis, (2) Cek alamat email tujuan pada Policy Guardrails, (3) Siapkan draf Email HTML via Resend ke gerbang HITL."
          : csvBlock
            ? "Memecah tugas: (1) Ekstrak berkas CSV penjualan marketplace, (2) Audit saldo kas & stok, (3) Bandingkan supplier, (4) Ajukan PO ke gerbang HITL."
            : isDeadstockIntent
              ? "Memecah instruksi menjadi 3 sub-tugas: (1) Audit SKU dead-stock >=35 hari, (2) Cek batas kebijakan diskon & HPP, (3) Ajukan kampanye diskon ke gerbang HITL."
              : isAuditOnlyIntent
                ? "Memecah instruksi menjadi 2 sub-tugas: (1) Audit kesehatan seluruh SKU gudang, (2) Evaluasi posisi saldo kas & cadangan kas aman."
                : "Memecah instruksi menjadi 5 sub-tugas: (1) Audit stok kritis, (2) Cek saldo kas & Policy Guardrail, (3) Bandingkan harga/MOQ pemasok, (4) Simulasi alokasi budget restock, (5) Siapkan draf PO & Email Resend ke gerbang HITL.",
    })
  );

  const runTool = (name: string, args: Record<string, unknown>) => {
    const category = TOOL_CATEGORIES[name] ?? "SAFE_READ";
    steps.push(
      makeStep(stepCounter++, {
        type: "TOOL_CALL",
        title: `Memanggil Tool: ${name}()`,
        detail:
          category === "CRITICAL_WRITE"
            ? "Memicu aksi kritis perubahan bisnis & pengiriman Email Resend."
            : "Menjalankan kueri basis data / pemrosesan berkas secara otonom.",
        toolName: name,
        toolCategory: category,
        payload: args,
      })
    );
    const out = executeAgentTool(name, args);
    if (out.generatedReport) {
      generatedReports.push(out.generatedReport);
    }
    if (out.triggeredApproval) {
      newApprovals.push(out.triggeredApproval);
      steps.push(
        makeStep(stepCounter++, {
          type: "HITL_GATE",
          title: `Gerbang Human-in-the-Loop Aktif (${out.triggeredApproval.id})`,
          detail: `Aksi "${out.triggeredApproval.title}" ditahan otomatis untuk verifikasi manusia.`,
          toolName: name,
          toolCategory: "CRITICAL_WRITE",
          payload: {
            approvalId: out.triggeredApproval.id,
            guardrailsTriggered: out.triggeredApproval.guardrailsTriggered,
            financialImpact: out.triggeredApproval.financialImpact,
          },
        })
      );
    } else {
      steps.push(
        makeStep(stepCounter++, {
          type: "TOOL_RESULT",
          title: `Hasil Tool: ${name}()`,
          detail: "Respons terstruktur diterima oleh agen.",
          toolName: name,
          toolCategory: category,
          payload: out.result,
        })
      );
    }
    return out;
  };

  let finalReply = "";

  if (isReportDocIntent) {
    const requestedTypes: BusinessReportType[] = [];
    if (
      lower.includes("penjualan") ||
      lower.includes("order") ||
      lower.includes("pembeli")
    ) {
      requestedTypes.push("SALES_ORDERS");
    }
    if (
      lower.includes("stok") ||
      lower.includes("stock") ||
      lower.includes("gudang") ||
      lower.includes("barang")
    ) {
      requestedTypes.push("INVENTORY_STOCK");
    }
    if (
      lower.includes("pemesanan") ||
      lower.includes("po") ||
      lower.includes("pengadaan") ||
      lower.includes("supplier")
    ) {
      requestedTypes.push("PROCUREMENT_PO");
    }
    if (requestedTypes.length === 0) {
      requestedTypes.push("EXECUTIVE_SUMMARY");
    }

    for (const rType of requestedTypes) {
      runTool("generate_business_report", { report_type: rType });
    }

    finalReply = [
      `Saya telah menyusun **${generatedReports.length} dokumen laporan bisnis resmi** langsung dari basis data KasStok:`,
      ``,
      ...generatedReports.map(
        (r) =>
          `- **${r.title}** (${r.rows.length} baris data) - ${r.summaryMetrics
            .slice(0, 2)
            .map((m) => `${m.label}: **${m.value}**`)
            .join(", ")}`
      ),
      ``,
      `Klik tombol **Buka / Cetak PDF** atau **Unduh CSV** pada kartu dokumen di bawah ini untuk menyimpan berkas laporan secara langsung.`,
    ].join("\n");
  } else if (isOrdersIntent) {
    const ordOut = runTool("get_customer_orders_summary", {
      channel: "ALL",
      limit: 10,
    });
    const totalOrders = Number(ordOut.result.totalOrdersCount || 0);
    const uniqueBuyers = Number(ordOut.result.uniqueBuyersCount || 0);
    const repeatBuyers = Number(ordOut.result.repeatBuyersCount || 0);
    const totalRev = Number(ordOut.result.totalRevenueRp || 0);
    const totalUnits = Number(ordOut.result.totalUnitsSold || 0);
    const byChannel =
      (ordOut.result.byChannel as Record<
        string,
        { orders: number; units: number; revenueRp: number }
      >) ?? {};

    finalReply = [
      `Berdasarkan data pesanan pembeli sintetis di basis data KasStok saat ini:`,
      `- **Jumlah Pembeli Unik:** **${uniqueBuyers} orang** (${repeatBuyers} di antaranya sudah melakukan *repeat order*)`,
      `- **Total Pesanan Masuk:** **${totalOrders} order** (${totalUnits} unit produk terjual)`,
      `- **Total Omzet Order:** **Rp${totalRev.toLocaleString("id-ID")}**`,
      ``,
      `### Sebaran Per Kanal Penjualan`,
      ...Object.entries(byChannel).map(
        ([ch, stat]) =>
          `- **${ch}:** ${stat.orders} order (${stat.units} unit) - **Rp${stat.revenueRp.toLocaleString("id-ID")}**`
      ),
      ``,
      `Anda dapat meminta *"Buatkan dokumen laporan penjualan"* jika ingin mengunduh daftar rincian seluruh pesanan dalam format **PDF** atau **CSV**.`,
    ].join("\n");
  } else if (isLowStockEmailIntent) {
    const inv = runTool("get_inventory_status", { filter: "LOW_AND_CRITICAL" });
    const cash = runTool("get_cashflow_summary", {});
    const urgentItems =
      (inv.result.items as Array<{
        id: string;
        name: string;
        currentStock: number;
        reorderPoint: number;
      }>) ?? [];

    if (urgentItems.length > 0) {
      const targetEmail = String(
        cash.result.alertRecipientEmail || "owner.demo@demo.kasstok.id"
      );
      runTool("send_low_stock_alert_email", {
        recipient_email: targetEmail,
        subject: `[Peringatan Stok Menipis] ${urgentItems.length} SKU Perlu Segera Restock`,
        body_note: `Terdeteksi ${urgentItems.length} produk yang stoknya sudah turun di bawah batas minimum (Reorder Point). Harap tinjau daftar berikut dan jadwalkan pengadaan ulang.`,
        product_ids: urgentItems.map((i) => i.id),
      });

      finalReply = [
        `Saya menemukan **${urgentItems.length} SKU dengan stok menipis/kritis** di gudang:`,
        ``,
        `### Daftar Peringatan Stok`,
        ...urgentItems.map(
          (i) =>
            `- **${i.name}**: sisa **${i.currentStock}** (batas minimal ${i.reorderPoint})`
        ),
        ``,
        `Menunggu Otorisasi Manusia (Human-in-the-Loop): Draf **Email Peringatan via Resend API** ke \`${targetEmail}\` telah disiapkan di Gerbang Persetujuan. Anda bisa mengganti alamat email tujuan di kartu tersebut sebelum klik **Setujui & Kirim Email**.`,
      ].join("\n");
    } else {
      finalReply = "Seluruh stok produk di gudang saat ini berada pada level aman.";
    }
  } else if (isDeadstockIntent) {
    const inv = runTool("get_inventory_status", { filter: "DEAD_STOCK" });
    runTool("get_cashflow_summary", {});
    const deadItems =
      (inv.result.items as Array<{
        id: string;
        name: string;
        currentStock: number;
        daysSinceLastSale: number;
        costPriceRp: number;
        sellingPriceRp: number;
      }>) ?? [];

    if (deadItems.length > 0) {
      const targetDiscountPct = isReplan ? 15 : 25;
      const discountPayload = deadItems.map((item) => ({
        product_id: item.id,
        discount_percent: targetDiscountPct,
      }));
      const actionOut = runTool("apply_deadstock_discount", {
        campaign_name: isReplan
          ? "Promo Pencairan Modal Konservatif (Revisi HITL)"
          : "Flash Sale Pencairan Modal Akhir Pekan",
        broadcast_message: `Halo Pelanggan Setia Toko Berkah Nusantara! Nikmati Promo Spesial Hemat ${targetDiscountPct}% untuk koleksi pilihan hari ini. Stok terbatas!`,
        reasoning: isReplan
          ? `Menyesuaikan diskon turun ke ${targetDiscountPct}% mengikuti umpan balik pemilik toko agar margin keuntungan per unit lebih tinggi.`
          : `Ditemukan ${deadItems.length} SKU mengendap 47-64 hari tanpa transaksi. Diskon ${targetDiscountPct}% menjaga harga jual tetap di atas HPP sekaligus mempercepat perputaran kas.`,
        items: discountPayload,
      });

      const recovRp = Number(actionOut.result.projectedCashRecoveryRp || 0);
      finalReply = [
        `Saya telah mengaudit gudang dan menemukan **${deadItems.length} SKU Dead-Stock** yang tidak terjual selama 47-64 hari.`,
        ``,
        `### Ringkasan Rencana Pencairan Modal`,
        ...deadItems.map(
          (d) =>
            `- **${d.name}** (${d.currentStock} unit, mengendap ${d.daysSinceLastSale} hari): usulan diskon **${targetDiscountPct}%** (tetap aman di atas modal Rp${d.costPriceRp.toLocaleString("id-ID")}).`
        ),
        `- **Potensi Pemulihan Kas Kotor:** Rp${recovRp.toLocaleString("id-ID")}`,
        ``,
        `Menunggu Otorisasi Manusia (Human-in-the-Loop): Aksi perubahan harga katalog dan pengiriman email promo via Resend ditahan di Gerbang Persetujuan.`,
      ].join("\n");
    } else {
      finalReply =
        "Saat ini tidak ditemukan produk berstatus Dead-Stock di gudang Anda.";
    }
  } else if (isTransactionsIntent) {
    const txOut = runTool("get_recent_transactions", { limit: 6, type: "ALL" });
    const rows =
      (txOut.result.recentTransactions as Array<{
        type: string;
        category: string;
        amountRp: number;
        description: string;
      }>) ?? [];

    finalReply = [
      `Berikut ringkasan mutasi **Buku Kas** terbaru (Saldo Aktif: **Rp${Number(txOut.result.cashBalanceRp).toLocaleString("id-ID")}**):`,
      `- Total Kas Masuk: **+Rp${Number(txOut.result.totalInRp).toLocaleString("id-ID")}** | Total Kas Keluar: **-Rp${Number(txOut.result.totalOutRp).toLocaleString("id-ID")}**`,
      ``,
      `### Transaksi Terbaru`,
      ...rows.map(
        (t) =>
          `- [${t.type === "IN" ? "MASUK" : "KELUAR"}] **${t.category}** (${t.type === "IN" ? "+" : "-"}Rp${t.amountRp.toLocaleString("id-ID")}) - ${t.description}`
      ),
    ].join("\n");
  } else if (isPoStatusIntent) {
    const poOut = runTool("get_purchase_orders_and_emails", {});
    const pos =
      (poOut.result.recentPurchaseOrders as Array<{
        poNumber: string;
        supplierName: string;
        totalAmountRp: number;
        status: string;
      }>) ?? [];
    const emails =
      (poOut.result.recentEmailDispatches as Array<{
        subject: string;
        to: string;
        delivered: boolean;
      }>) ?? [];

    finalReply = [
      `Status **Purchase Order, Email Resend & Antrean HITL** saat ini:`,
      `- Antrean Persetujuan HITL menunggu: **${Number(poOut.result.pendingApprovalsCount || 0)} aksi**`,
      `- Total Purchase Order tercatat: **${pos.length} PO**`,
      ...pos
        .slice(0, 4)
        .map(
          (p) =>
            `- **${p.poNumber}** ke ${p.supplierName} (Rp${p.totalAmountRp.toLocaleString("id-ID")}) - Status: ${p.status}`
        ),
      `- Riwayat Email Resend keluar: **${emails.length} email**`,
    ].join("\n");
  } else if (isAuditOnlyIntent) {
    const invAll = runTool("get_inventory_status", { filter: "ALL" });
    const cash = runTool("get_cashflow_summary", {});
    const allItems =
      (invAll.result.items as Array<{ status: string; name: string }>) ?? [];
    const critCount = allItems.filter((i) => i.status === "CRITICAL_LOW").length;
    const lowCount = allItems.filter((i) => i.status === "LOW").length;
    const deadCount = allItems.filter((i) => i.status === "DEAD_STOCK").length;

    finalReply = [
      `Berikut hasil audit operasional **${cash.result.storeName}** saat ini:`,
      `- **Saldo Kas Aktif:** Rp${Number(cash.result.cashBalanceRp).toLocaleString("id-ID")} (Anggaran belanja aman: **Rp${Number(cash.result.recommendedMaxSafeSpendRp).toLocaleString("id-ID")}**)`,
      `- **Stok Kritis (<2 Hari Habis):** ${critCount} SKU`,
      `- **Stok Menipis (Di Bawah ROP):** ${lowCount} SKU`,
      `- **Stok Mengendap (Dead-Stock >=35 Hari):** ${deadCount} SKU`,
      ``,
      `Ketik perintah seperti *"Siapkan restock stok kritis"* atau *"Kirim email peringatan stok menipis via Resend"* untuk menindaklanjuti.`,
    ].join("\n");
  } else {
    let csvSummaryLine = "";
    let csvUrgentIds: string[] = [];

    if (csvBlock) {
      const csvOut = runTool("analyze_sales_csv_report", {
        csv_content: csvBlock,
      });
      const rowCount = Number(csvOut.result.processedRowCount || 0);
      const grossRp = Number(csvOut.result.totalGrossSalesRp || 0);
      const profitRp = Number(csvOut.result.grossProfitRp || 0);
      const marginPct = Number(csvOut.result.grossMarginPercent || 0);
      const expRp = Number(csvOut.result.totalOperationalExpensesRp || 0);
      csvUrgentIds = (csvOut.result.urgentProductIds as string[]) ?? [];
      csvSummaryLine = `- **Kalkulasi Rekap CSV Harian:** ${rowCount} SKU terjual, Omzet **Rp${grossRp.toLocaleString("id-ID")}**, Laba Kotor **Rp${profitRp.toLocaleString("id-ID")} (${marginPct}%)**, Biaya Operasional **Rp${expRp.toLocaleString("id-ID")}** (${csvUrgentIds.length} SKU membutuhkan pengisian stok segera).\n`;
    }

    const inv = runTool("get_inventory_status", { filter: "LOW_AND_CRITICAL" });
    const cash = runTool("get_cashflow_summary", {});
    const urgentItems =
      (inv.result.items as Array<{ id: string; name: string }>) ?? [];
    const requestedBudget = parseRupiahBudgetFromPrompt(combinedForParsing);
    const defaultSafeRp = Math.max(
      1200000,
      Number(cash.result.recommendedMaxSafeSpendRp || 3450000)
    );
    const targetBudgetRp =
      requestedBudget ??
      (isReplan
        ? Math.max(1150000, Math.round(defaultSafeRp * 0.5))
        : defaultSafeRp);

    const compareIds = Array.from(
      new Set([...csvUrgentIds, ...urgentItems.slice(0, 4).map((i) => i.id)])
    );
    runTool("compare_supplier_offers", {
      product_ids: compareIds,
    });

    const sim = runTool("simulate_restock_plan", {
      max_budget_rp: targetBudgetRp,
    });

    const groups =
      (sim.result.groupedBySupplier as Array<{
        supplierId: string;
        supplierName: string;
        totalSupplierRp: number;
        items: Array<{
          productId: string;
          productName: string;
          recommendedQty: number;
          unitPriceRp: number;
          subtotalRp: number;
        }>;
      }>) ?? [];

    for (const grp of groups) {
      runTool("create_and_send_po", {
        supplier_id: grp.supplierId,
        items: grp.items.map((i) => ({
          product_id: i.productId,
          quantity: i.recommendedQty,
        })),
        reasoning: isReplan
          ? `Rencana revisi (Adaptive Re-planning) mengikuti koreksi pemilik toko dengan plafon lebih hemat Rp${targetBudgetRp.toLocaleString("id-ID")} pada SKU paling mendesak.`
          : `Stok SKU unggulan berada di level kritis (<2 hari habis). ${grp.supplierName} dipilih karena menawarkan harga grosir terbaik dengan lead time cepat, serta total belanja tetap menjaga cadangan kas toko.`,
        notes: isReplan
          ? "PO Revisi sesuai koreksi pemilik toko - mohon kirim segera."
          : "Pengadaan prioritas stok fast-moving - mohon proses dan balas email ini dengan resi pengiriman.",
      });
    }

    const totalAllocated = Number(sim.result.allocatedRp || 0);
    const cashAfter = Number(sim.result.cashAfterRestockRp || 0);

    finalReply = [
      isReplan
        ? `Saya telah menyusun ulang rencana pengadaan (**Adaptive Re-planning**) sesuai catatan koreksi Anda:`
        : `Saya telah menjalankan audit stok kritis, mengecek batas aman kas, dan membandingkan harga grosir antar pemasok:`,
      ``,
      `### Hasil Perencanaan Otonom`,
      ...(csvSummaryLine ? [csvSummaryLine.trim()] : []),
      `- **Anggaran Restock yang Digunakan:** Rp${totalAllocated.toLocaleString("id-ID")} (dari plafon simulasi Rp${targetBudgetRp.toLocaleString("id-ID")})`,
      `- **Proyeksi Sisa Kas Toko:** Rp${cashAfter.toLocaleString("id-ID")}`,
      ...groups.map(
        (g) =>
          `- **Draf PO ke ${g.supplierName}:** ${g.items.length} SKU senilai **Rp${g.totalSupplierRp.toLocaleString("id-ID")}**`
      ),
      ``,
      `Menunggu Otorisasi Manusia (Human-in-the-Loop): Eksekusi ditahan pada **${newApprovals.length} kartu Gerbang Persetujuan**. Anda dapat mengubah kuantitas atau email tujuan Resend, memilih Revisi Ulang, atau klik **Setujui & Kirim PO**.`,
    ].join("\n");
  }

  if (fallbackReason) {
    finalReply += `\n\n*(Catatan Sistem: Dijalankan melalui mesin eksekusi lokal karena koneksi Gemini API mengembalikan: ${fallbackReason.slice(0, 120)})*`;
  }

  steps.push(
    makeStep(stepCounter++, {
      type: "FINAL_ANSWER",
      title: "Siklus Agen Selesai",
      detail:
        newApprovals.length > 0
          ? `${newApprovals.length} aksi kritis menunggu keputusan manusia di Gerbang Persetujuan.`
          : "Analisis selesai disajikan.",
    })
  );

  const runRecord: AgentRunRecord = {
    id: `RUN-${Date.now()}`,
    createdAt: new Date().toISOString(),
    userPrompt,
    engineMode: "LOCAL_FALLBACK_ENGINE",
    modelName:
      "deterministic-tool-runner (Isi GEMINI_API_KEY dari Google AI Studio untuk live Gemini)",
    steps,
    finalReply,
    triggeredApprovalIds: newApprovals.map((a) => a.id),
    generatedReportIds: generatedReports.map((r) => r.id),
  };

  persistAgentRun(runRecord);
  return { run: runRecord, newApprovals, generatedReports };
}

function persistAgentRun(run: AgentRunRecord): void {
  const db = getDatabase();
  db.agentRuns.unshift(run);
  if (db.agentRuns.length > 15) {
    db.agentRuns = db.agentRuns.slice(0, 15);
  }
  saveDatabase(db);

  appendAuditLog({
    actor: "AI_AGENT",
    actorLabel:
      run.engineMode === "LIVE_GEMINI_API"
        ? `Gemini Agent (${run.modelName})`
        : "KasStok Agent Engine",
    eventType: "AGENT_WORKFLOW_COMPLETED",
    summary: `Menjalankan instruksi: "${run.userPrompt.slice(0, 72)}${run.userPrompt.length > 72 ? "..." : ""}"`,
    details: `Total langkah: ${run.steps.length} | Approval HITL dipicu: ${run.triggeredApprovalIds.length}`,
    badge: run.triggeredApprovalIds.length > 0 ? "GUARDED" : "SAFE",
  });
}
