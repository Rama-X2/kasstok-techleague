# KasStok - Operasional Kas Harian, Gudang & Agen AI Pengadaan Stok UMKM

> **Tech League 2026 - Google Developer Group on Campus (GDGoC) IPB University**  
> **Cabang Lomba:** Software Development  
> **Tema:** *"Agentic Era: Human-AI Collaboration in the Digital Economy"*  
> **Tim:** Malas Ngoding - Universitas Linggabuana PGRI Sukabumi  
> *(Muhamad Ihsan, Ade Ramadhani Putra, M Hasbi Hasbullah, Sazkia Salsabila)*  
> **Live Demo (Tanpa Login):** https://kasstok-techleague.vercel.app

**KasStok** adalah aplikasi web operasional harian dan agen pengadaan stok otonom (*Agentic Operations & Cash-Safe Procurement Platform*) untuk **pemilik UMKM ritel / toko online multi-channel di Indonesia**. Aplikasi ini menyatukan pencatatan kas & kalkulasi laba harian dari berkas CSV, manajemen gudang & etalase katalog penuh (CRUD), serta **Agen AI Otonom berbasis Google Gemini** dengan gerbang **Configurable Human-in-the-Loop (HITL)** dan pengiriman surel nyata melalui **Resend Email API**.

---

## Key Features

1. **Buku Kas Harian (In/Out), Catat Penjualan Cepat & Kalkulator Rekap Excel (`.xlsx`) / CSV**
   - Pemilik toko dapat mencatat **Penjualan Cepat (`Catat Penjualan`)** atau kas masuk/keluar manual, maupun mengunggah berkas **Microsoft Excel (`.xlsx`)** dan **`.csv`** rekap penjualan & biaya harian (tersedia tombol *Template Excel `.xlsx`*, *Template CSV*, dan *Muat Contoh Data*).
   - Sistem otomatis menghitung **Omzet Harian, Total Modal (HPP), Laba Kotor, Margin (%), Biaya Operasional, dan Arus Kas Bersih**, lalu membukukannya langsung ke **Buku Kas**, mengurangi stok gudang, dan mencatat pesanan pembeli.
2. **Manajemen Gudang & Pemasok Full CRUD, Filter Kategori, Sortir & Pratinjau Etalase Toko**
   - Mendukung penambahan barang baru, **edit detail produk (nama, harga modal/jual, ROP)**, pencatatan penjualan / perubahan stok manual, kotak pencarian instan, **filter kategori & pengurutan stok/laju jual/harga**, grafik distribusi kesehatan stok, **CRUD penuh pemasok B2B (tambah, edit, hapus)**, serta **Pratinjau Etalase Katalog** yang langsung menampilkan harga diskon aktif.
3. **Analitik Pesanan Pembeli Sintetis, Generator Dokumen Resmi (PDF, Excel `.xlsx`, Word `.docx`), Chat AI Tersinkron & 12 Autonomous Tools (`@google/genai` Interactions API)**
   - Tersedia pada halaman utama *Command Center* maupun **Floating AI Chat Popup** di pojok kanan bawah seluruh halaman yang **tersinkron dua arah dengan panel Riwayat Sesi** sehingga pengguna dapat bertanya jumlah pembeli/order, meminta pembuatan dokumen laporan resmi siap unduh **PDF, Microsoft Excel (`.xlsx`), dan Microsoft Word (`.docx`)** (*Laporan Penjualan & Order*, *Laporan Stok Barang*, *Laporan Pemesanan PO*, dan *Ringkasan Eksekutif*), atau memberi perintah pengadaan kapan saja.
   - Agen memecah sub-tugas secara otonom menggunakan **12 *tools* terprogram**: `get_inventory_status`, `get_cashflow_summary`, `get_customer_orders_summary`, `get_recent_transactions`, `get_purchase_orders_and_emails`, `compare_supplier_offers`, `analyze_sales_csv_report`, `simulate_restock_plan`, `generate_business_report`, `create_and_send_po`, `send_low_stock_alert_email`, dan `apply_deadstock_discount`.
4. **Transparansi Penuh (*Jejak Eksekusi Sistem*) & Gerbang Persetujuan HITL**
   - Seluruh tahapan penalaran agen dan *payload* JSON pemanggilan *tool* ditampilkan transparan di layar.
   - Sebelum uang kas berkurang, harga etalase berubah, atau email keluar, agen **wajib berhenti** di **Gerbang Persetujuan (HITL)**. Pemilik toko dapat mengatur *Policy Guardrails*, mengedit kuantitas/diskon/alamat email (*Ubah Detail*), meminta **Revisi Ulang (*Adaptive Re-plan*)**, menolak, atau menyetujui eksekusi.
5. **Aksi Eksternal Nyata (Resend Email API, Dokumen Office `.xlsx`/`.docx`/PDF & PDF PO)**
   - Setelah diotorisasi manusia, sistem memperbarui saldo kas & stok basis data, mengirimkan **Email HTML resmi via Resend API** (untuk Purchase Order pemasok, Peringatan Stok Menipis, & Kampanye Promo), menghasilkan dokumen **PDF Purchase Order** serta ekspor **Excel (`.xlsx`), Word (`.docx`), PDF, dan CSV** (Laporan Bisnis, Inventori, Buku Kas, Pesanan Pembeli, & Audit Log), lalu merekam ke **Immutable Audit Log**.

---

## Tech Stack

| Komponen | Teknologi & Versi | Lisensi |
| :--- | :--- | :--- |
| **Fullstack Framework** | Next.js `15.5.31` (App Router, React `19.3.1`) | MIT License |
| **Bahasa Pemrograman** | TypeScript `5.9.3` (Runtime Node.js `v24`) | Apache-2.0 License |
| **AI SDK & Model** | `@google/genai` `3.12.0` (`gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` / `gemini-helium` via Google AI Studio) | Apache-2.0 License |
| **External Email API** | Resend Email HTTP API (`POST https://api.resend.com/emails`) | Public REST API |
| **Dokumen Office (`.xlsx` & `.docx`)** | `exceljs` `4.4.0` (Upload & Ekspor Microsoft Excel `.xlsx`), `docx` `9.23.0` (Ekspor Microsoft Word `.docx`) | MIT License |
| **Styling, Font & Icons** | Tailwind CSS `4.3.5` (MIT), `lucide-react` `0.475.0` (ISC), Google Fonts `Plus Jakarta Sans` & `JetBrains Mono` | MIT / ISC / SIL OFL 1.1 |
| **Database Layer** | Persistent JSON Store + Supabase PostgreSQL (`@supabase/supabase-js` `2.121.0`, skema di `supabase/schema.sql`) | MIT License |
| **Deployment** | Vercel + GitHub Public Repository | Free Tier |

---

## System Prerequisites

- **Node.js** versi `>= 20.0.0` (direkomendasikan LTS / v22 / v24)
- **npm** versi `>= 10.0.0`
- *(Opsional)* **Google Gemini API Key** gratis dari [Google AI Studio](https://aistudio.google.com/apikey) untuk mode penalaran LLM langsung (tersedia *Local Deterministic Tool Runner* agar tetap dapat diuji penuh secara instan).
- *(Opsional)* **Resend API Key** gratis (3.000 email/bulan di [resend.com/api-keys](https://resend.com/api-keys)) untuk pengiriman email HTML nyata ke kotak masuk.

---

## Environment Variables

Salin berkas `.env.example` menjadi `.env.local` pada direktori utama proyek *(jangan unggah `.env.local` ke GitHub)*:

```env
# 1. Google Gemini API (Gratis dari Google AI Studio)
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite

# 2. Resend Email API (Gratis 3.000 email/bulan di https://resend.com/api-keys)
RESEND_API_KEY=re_your_resend_api_key
RESEND_FROM_EMAIL=KasStok <onboarding@resend.dev>
RESEND_TEST_TO_EMAIL=your_email@gmail.com

# 3. Opsional: Supabase PostgreSQL Cloud
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
```

---

## Getting Started

1. **Clone repositori ini:**
   ```bash
   git clone https://github.com/Rama-X2/kasstok-techleague.git
   cd kasstok-techleague
   ```
2. **Instal seluruh pustaka (*dependencies*):**
   ```bash
   npm install
   ```
3. **Konfigurasi environment (opsional untuk mode live Gemini & Resend):**
   ```bash
   cp .env.example .env.local
   ```
4. **Jalankan server pengembangan:**
   ```bash
   npm run dev
   ```
5. Buka `http://localhost:3000` pada peramban (*browser*).

---

## Usage Example

1. Buka **KasStok** di `https://kasstok-techleague.vercel.app` atau `http://localhost:3000` (langsung masuk ke sesi demo `Pemilik Toko (Demo)` tanpa hambatan login).
2. Buka menu **Buku Kas & Rekap**, klik **Muat Contoh Data** (atau unggah berkas **Excel `.xlsx`** / `.csv`) -> klik **Hitung Kalkulasi** untuk melihat Omzet, HPP, Laba Kotor, Margin (%), dan Biaya Operasional -> klik **Bukukan ke Buku Kas & Kurangi Stok**, lalu coba ekspor ke **Excel (`.xlsx`)** / **Word (`.docx`)**.
3. Klik **`Catat Penjualan`** di header atas (atau buka menu **Gudang & Etalase SKU**) untuk mencoba pencatatan pembeli baru, filter kategori & pengurutan, tombol **Edit** detail produk, serta **Etalase Toko**.
4. Klik tombol mengambang **Tanya KasStok AI** di pojok kanan bawah (tersinkron otomatis dengan menu utama + tombol **Riwayat**), lalu coba tanyakan **"Berapa orang yang sudah melakukan order?"**, **"Buatkan dokumen laporan penjualan & stok"** (langsung menghasilkan kartu unduh **PDF, Excel `.xlsx`, & Word `.docx`**), atau jalankan **"Audit stok kritis & siapkan PO aman kas"**, dan periksa **Jejak Eksekusi Sistem** (klik **Payload** untuk melihat JSON basis data).
5. Pada kolom **Gerbang Persetujuan (HITL)**, coba klik **Ubah Detail**, coba **Revisi Ulang**, atau klik **Setujui & Kirim PO (Email)** -> unduh **PDF Purchase Order** dan periksa riwayat di **Email Keluar (Resend API)** serta **Batas Kendali & Audit**.

---

## Demo Credentials

Aplikasi dirancang **tanpa hambatan login (*Zero-Auth Friction*)** untuk pengujian mandiri (*smoke test*) dewan juri dan pemilih QR Poster:

- **Sesi Demo Otomatis:** `Pemilik Toko (Demo)` (*Pemilik UMKM - Toko Berkah Nusantara*)
- **Data Uji & Privasi:** 100% menggunakan **data sintetis/fiktif** (13 SKU produk, 14 pesanan pembeli anonim `CUST-001`..`CUST-011`, 3 pemasok B2B `@demo.kasstok.id`, alamat notifikasi sintetis `owner.demo@demo.kasstok.id`, dan buku kas simulasi tanpa data pribadi nyata).
- **Reset Pengujian:** Klik tombol **`Reset Data Simulasi`** di pojok kiri bawah *sidebar* kapan saja untuk mengembalikan saldo kas (`Rp8.450.000`), stok gudang, buku kas, dan antrean persetujuan ke kondisi awal.

---

## License & Acknowledgments

- Proyek ini dilisensikan di bawah **MIT License** (lihat berkas `LICENSE`) - Hak Kekayaan Intelektual milik **Tim Malas Ngoding**.
- **Deklarasi Pemanfaatan Alat Bantu AI (Sesuai Ketentuan Orisinalitas Tech League 2026):** Dalam proses pengembangan perangkat lunak ini, tim memanfaatkan asisten pengkodean AI (**Google Antigravity** dan **Google Gemini**) sebagai alat bantu *brainstorming* arsitektur, penyusunan komponen kode, *debugging*, dan perapihan dokumentasi. Seluruh logika produk, skenario bisnis UMKM, serta validasi sistem dikendalikan oleh anggota tim.
- Pustaka & aset pihak ketiga (*Next.js, React, Google Gen AI SDK, ExcelJS, docx, Tailwind CSS, Lucide Icons, Supabase JS, Resend REST API, serta Google Fonts Plus Jakarta Sans & JetBrains Mono berlisensi SIL OFL 1.1*) digunakan secara legal sesuai lisensi masing-masing.
