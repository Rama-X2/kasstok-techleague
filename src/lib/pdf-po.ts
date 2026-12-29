import { PurchaseOrder, StoreProfile } from "@/types/kasstok";

export function formatRp(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function openPrintablePurchaseOrder(
  po: PurchaseOrder,
  store: StoreProfile
): void {
  if (typeof window === "undefined") return;

  const win = window.open("", "_blank", "width=880,height=920");
  if (!win) {
    alert("Izinkan pop-up browser untuk membuka dan menyimpan PDF Purchase Order.");
    return;
  }

  const rowsHtml = po.items
    .map(
      (item, idx) => `
      <tr>
        <td style="padding:11px 12px;border-bottom:1px solid #e4e4e7;text-align:center;color:#71717a;">${idx + 1}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e4e4e7;font-family:'JetBrains Mono',monospace;font-size:12px;color:#3f3f46;">${escapeHtml(item.sku)}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e4e4e7;font-weight:600;color:#18181b;">${escapeHtml(item.productName)}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e4e4e7;text-align:right;font-variant-numeric:tabular-nums;">${item.quantity} pcs</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e4e4e7;text-align:right;font-variant-numeric:tabular-nums;color:#52525b;">${formatRp(item.unitPriceRp)}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e4e4e7;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;color:#18181b;">${formatRp(item.subtotalRp)}</td>
      </tr>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(po.poNumber)} - ${escapeHtml(store.storeName)}</title>
  <style>
    body {
      font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif;
      color: #18181b;
      margin: 0;
      padding: 40px;
      background: #ffffff;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #18181b;
      padding-bottom: 20px;
      margin-bottom: 26px;
    }
    .badge {
      display: inline-block;
      background: #eff6ff;
      color: #1e3a8a;
      border: 1px solid #bfdbfe;
      font-weight: 700;
      font-size: 10px;
      padding: 4px 10px;
      border-radius: 6px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-bottom: 26px;
    }
    .box {
      background: #fafaf9;
      border: 1px solid #e7e5e4;
      border-radius: 8px;
      padding: 15px 18px;
      font-size: 13px;
      line-height: 1.6;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      margin-bottom: 22px;
    }
    th {
      background: #18181b;
      color: #ffffff;
      padding: 10px 12px;
      text-align: left;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .total-box {
      margin-left: auto;
      width: 340px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 16px 20px;
    }
    .footer {
      margin-top: 36px;
      padding-top: 16px;
      border-top: 1px solid #e4e4e7;
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: #71717a;
    }
    @media print {
      .no-print { display: none; }
      body { padding: 16px; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:20px;display:flex;justify-content:flex-end;gap:10px;">
    <button onclick="window.print()" style="background:#1e3a8a;color:#fff;border:none;padding:10px 18px;border-radius:6px;font-weight:700;cursor:pointer;font-size:13px;">
      Cetak / Simpan sebagai PDF
    </button>
  </div>

  <div class="header">
    <div>
      <div class="badge">Dokumen Pengadaan Terotorisasi (HITL)</div>
      <h1 style="margin:10px 0 4px;font-size:24px;letter-spacing:-0.02em;color:#18181b;">PURCHASE ORDER</h1>
      <div style="font-size:13px;color:#52525b;">No. Referensi: <strong style="font-family:monospace;color:#1e3a8a;">${escapeHtml(po.poNumber)}</strong></div>
    </div>
    <div style="text-align:right;font-size:13px;line-height:1.55;">
      <div style="font-weight:800;font-size:17px;letter-spacing:-0.02em;color:#18181b;">KasStok</div>
      <div style="color:#52525b;">${escapeHtml(store.storeName)}</div>
      <div style="font-size:12px;color:#71717a;">Otorisasi: ${new Date(po.approvedAt).toLocaleString("id-ID")}</div>
    </div>
  </div>

  <div class="grid">
    <div class="box">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:#1e3a8a;margin-bottom:6px;">PEMESAN (BUYER)</div>
      <div><strong>${escapeHtml(store.storeName)}</strong></div>
      <div>Penanggung Jawab: ${escapeHtml(store.ownerName)}</div>
      <div style="color:#52525b;">${escapeHtml(store.businessCategory)}</div>
    </div>
    <div class="box">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:#1e3a8a;margin-bottom:6px;">MITRA PEMASOK (SUPPLIER)</div>
      <div><strong>${escapeHtml(po.supplierName)}</strong> - ${escapeHtml(po.supplierCity)}</div>
      <div>Kontak Email: <span style="font-family:monospace;">${escapeHtml(po.supplierEmail)}</span></div>
      <div style="color:#52525b;">Estimasi Pengiriman: ${po.leadTimeDays} Hari Kerja</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="text-align:center;width:44px;">No</th>
        <th style="width:125px;">SKU</th>
        <th>Nama Barang</th>
        <th style="text-align:right;width:90px;">Qty</th>
        <th style="text-align:right;width:120px;">Harga Grosir</th>
        <th style="text-align:right;width:130px;">Subtotal</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="total-box">
    <div style="display:flex;justify-content:space-between;font-size:13px;color:#52525b;margin-bottom:8px;">
      <span>Jumlah SKU Dipesan</span>
      <strong style="color:#18181b;">${po.items.length} Item</strong>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:17px;color:#1e3a8a;border-top:1px solid #cbd5e1;padding-top:10px;font-variant-numeric:tabular-nums;">
      <strong>TOTAL NILAI PO</strong>
      <strong>${formatRp(po.totalAmountRp)}</strong>
    </div>
  </div>

  <div class="box" style="margin-top:22px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:#52525b;margin-bottom:4px;">CATATAN PENGIRIMAN & VERIFIKASI</div>
    <div>${escapeHtml(po.notes || "-")}</div>
    <div style="margin-top:8px;color:#1e3a8a;font-size:12px;">
      Disusun oleh Agen Operasional KasStok &bull; Divalidasi oleh ${escapeHtml(po.approvedBy)} &bull; Status Email Resend: ${po.emailDelivered ? "Terkirim" : "Pending"} (${escapeHtml(po.emailMode)})
    </div>
  </div>

  <div class="footer">
    <div>KasStok Operations - Data Sintetis Demo Tech League 2026</div>
    <div>Validator: <strong>${escapeHtml(po.approvedBy)}</strong></div>
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
