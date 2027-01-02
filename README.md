# KasStok - Operasional Kas Harian, Gudang & Agen AI Pengadaan Stok UMKM

> **Tech League 2026 - Google Developer Group on Campus (GDGoC) IPB University**  
> **Cabang Lomba:** Software Development  
> **Tema:** *"Agentic Era: Human-AI Collaboration in the Digital Economy"*  
> **Tim:** Malas Ngoding - Universitas Linggabuana PGRI Sukabumi  
> *(Muhamad Ihsan, Ade Ramadhani Putra, M Hasbi Hasbullah, Sazkia Salsabila)*  
> **Live Demo (Tanpa Login):** https://kasstok-techleague.vercel.app

**KasStok** adalah aplikasi *web* operasional harian dan agen pengadaan stok aman kas (*Agentic Operations & Cash-Safe Procurement Platform*) untuk **pemilik UMKM ritel *omnichannel* di Indonesia** menggunakan data sintetis **Toko Berkah Nusantara**. Aplikasi ini memadukan pembukuan kas harian dan kalkulator rekap Excel (`.xlsx`) / CSV, manajemen gudang serta pemasok penuh (*CRUD*), dan **Agen AI berbasis Google Gemini** dengan gerbang **Human-in-the-Loop (HITL)** tervalidasi *server*, isolasi sesi demo anonim, serta integrasi **Resend Email API**.

---

## Key Features

1. **Buku Kas Harian (In/Out), Catat Penjualan Cepat & Kalkulator Rekap Excel (`.xlsx`) / CSV**
   - Pemilik toko dapat mencatat **Penjualan Cepat (`Catat Penjualan`)**, kas masuk/keluar manual (menolak pengeluaran melebihi saldo dan mewajibkan konfirmasi eksplisit bila menembus cadangan kas), maupun mengunggah berkas **Microsoft Excel (`.xlsx`)** dan **`.csv`** (batas 3 MB, validasi ZIP sebelum pemuatan, penolakan formula *spreadsheet*, validasi kesalahan bernomor baris, pencegahan *oversell* lintas baris, serta validasi promo aktif terhadap HPP dan batas diskon).
   - Sebelum pembukuan, kalkulator menampilkan **saldo proyeksi** dan **selisih terhadap cadangan kas aman**; bila kas proyeksi turun melintasi cadangan, sistem mewajibkan konfirmasi eksplisit (`confirmReserveBreach: true`) dan memvalidasi ulang di *server* dengan validasi tipe boolean ketat (bukan konversi `Boolean(...)`).
   - Contoh terpadu (`FAS-Koko-L 3`, `FAS-Pash-Htm 5`, `HOM-LunchBox-3S 5`, `ELK-GaN-33W 4`, `EXPENSE 125000`) pada *seed* awal menghasilkan **17 unit terjual, omzet Rp1.298.000, HPP standar Rp682.000, laba kotor Rp616.000 (margin 47,5%), arus kas bersih Rp1.173.000, dan saldo Rp9.623.000** setelah satu pembukuan atomik idempoten.
2. **Manajemen Gudang & Pemasok Full CRUD, Filter Kategori, Sortir & Pratinjau Etalase Toko**
   - Mendukung penambahan barang baru, edit detail produk dengan validasi promo aktif terhadap HPP serta plafon diskon (menolak perubahan harga/HPP/batas diskon yang melanggar HPP dan menyediakan aksi eksplisit **Akhiri Promo Aktif Dulu** tanpa mematikan promo diam-diam), pencatatan penjualan/stok tervalidasi (menolak mode tak dikenal dan *oversell*), filter kategori, pengurutan, grafik kesehatan stok, CRUD pemasok B2B sintetis (`@demo.kasstok.id`), penandaan otomatis draf usang (`STALE`) bila produk atau pemasok terkait dihapus, serta **Pratinjau Etalase Katalog** yang diperbarui setelah respons *server*.
3. **Analitik Pesanan Sintetis, Generator Dokumen Resmi (PDF, `.xlsx`, `.docx`, `.csv`), Chat AI Tersinkron & 12 Autonomous Tools**
   - Tersedia pada layar utama **Ringkasan & Agen AI** maupun panel dialog **KasStok AI** dari *header* di kelima tab dengan satu pengendali permintaan bersama, status sibuk bersama, format waktu deterministik `id-ID` zona `Asia/Jakarta` di SSR dan klien, serta sinkronisasi versi sesi.
   - Instruksi, tujuan, lingkup SKU, dan plafon dinormalisasi sekali di *server* sebelum percabangan jalur Gemini, lokal, maupun hibrida; pertanyaan baca, status PO, batas kebijakan, dan kalimat negasi didahulukan agar tidak membuat, mengganti, atau membatalkan draf aktif.
   - Menggunakan **12 *tools* terprogram** (`@google/genai` *Interactions API* dengan kelanjutan lokal terkontrol dan batas waktu tunggal 18 detik): `get_inventory_status`, `get_cashflow_summary`, `get_customer_orders_summary`, `get_recent_transactions`, `get_purchase_orders_and_emails`, `compare_supplier_offers`, `analyze_sales_csv_report`, `simulate_restock_plan`, `generate_business_report`, `create_and_send_po`, `send_low_stock_alert_email`, dan `apply_deadstock_discount`.
4. **Kebijakan Kas Murni, Plafon Rencana Mengikat, Revisi Adaptif & Gerbang Persetujuan HITL**
   - Satu fungsi kebijakan murni (`src/lib/agent/policy.ts`) digunakan bersama oleh antarmuka, *tools*, dan validasi *server*: membedakan plafon permintaan pemilik, ruang belanja dari saldo saat ini `max(0, saldo aktif - cadangan minimum)`, sisa plafon rencana setelah PO terbayar pada rencana yang sama (tanpa pengurangan ganda), dan nilai usulan; batas persetujuan adalah nilai minimum dari ruang kas saat ini dan sisa plafon rencana.
   - Pengurai Rupiah membaca satu nominal penuh (termasuk `Rp350.000`, `350000`, `350rb`, `Rp350rb`, `Rp350 ribu`, `0,35 juta`, `Rp0,35 juta` menjadi `350000`; `0` tetap `0`), menolak format negatif/desimal tidak sah atau nominal bertentangan serta SKU tidak dikenal dengan permintaan klarifikasi tanpa mengubah antrean draf.
   - Mendukung **Revisi Ulang (*Adaptive Re-plan*)** dengan kolom **Anggaran Revisi (Rp)** yang menyaring MOQ dan plafon sebelum memilih pemasok (urut biaya satuan, waktu kirim, lalu keandalan), mempertahankan batas kelompok lintas pemasok saat satu draf direvisi, menampilkan perbandingan usulan awal, revisi, dan edit pemilik (*plafon, sisa plafon, pemasok, MOQ, unit, nilai, hari kirim, risiko jeda*), serta menggantikan draf lama secara atomik tanpa menghapus jejak draf sumber.
   - Nilai PO di atas ambang eskalasi risiko (`maxAutoSpendRp`) mewajibkan konfirmasi risiko ekstra yang terikat pada ID draf, versi draf, dan total nilai PO (kedaluwarsa otomatis setelah edit) serta tidak pernah menghapus batas keras plafon, cadangan kas, atau MOQ.
   - **Jejak eksekusi** menampilkan mode aktual per eksekusi (membedakan konfigurasi Gemini dari **Revisi Deterministik Lokal**), membaca `guardrailPolicies.minSafeCashReserveRp` (`Rp5.000.000` pada *seed*), memisahkan arsip historis **Saat analisis** dari **Kondisi terkini** per ID draf, durasi terukur, fakta numerik terhitung, dan rincian pemanggilan *tool* beserta JSON tersaring di panel lipat yang aksesibel lewat *keyboard*.
5. **Transaksi Aman Konkurensi, Resend Email API Terkendali & Bukti Keputusan**
   - Satu keputusan persetujuan hanya dapat menghasilkan satu *Purchase Order* (PO), satu debit kas (tanpa penggandaan `reservedCashRp`), dan satu entri pada **Riwayat audit demo** (catatan berurutan di aplikasi) melalui penulisan bersyarat (*optimistic concurrency* kolom `version`) yang memvalidasi ulang harga *server*, ketersediaan, kuantitas, MOQ, batas plafon/kas, dan versi secara atomik.
   - Status bisnis PO dipisahkan dari status pengiriman surel (`PENDING`, `ACCEPTED`, `FAILED`, `UNKNOWN`, `SIMULATED`) lengkap dengan opsi **Kirim Ulang Email Saja** (`RETRY_EMAIL`) jika gagal kirim, tanpa debit atau penambahan stok kedua, dan memperbarui bukti keputusan secara langsung saat status surel berubah.
   - Pada ruang lingkup demo, **pembelian dan penerimaan stok disimulasikan saat disetujui**, dan surel selalu menampilkan tujuan sintetis (`@demo.kasstok.id`) serta diproses hanya ke kotak uji terkendali *server* (`RESEND_TEST_TO_EMAIL`) atau berstatus `SIMULATED` (tidak pernah diklaim terkirim ke pemasok atau surel pribadi nyata).

---

## Tech Stack

### Pustaka Perangkat Lunak Utama (Sesuai `package-lock.json`)

| Pustaka | Versi Terkunci (`lockfile`) | Lisensi | Sumber / Repositori |
| :--- | :--- | :--- | :--- |
| `next` | `15.5.31` | MIT | https://github.com/vercel/next.js |
| `react` & `react-dom` | `19.3.1` | MIT | https://github.com/facebook/react |
| `typescript` | `5.9.3` | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `@google/genai` | `3.12.0` | Apache-2.0 | https://github.com/googleapis/js-genai |
| `@supabase/supabase-js` | `2.121.0` | MIT | https://github.com/supabase/supabase-js |
| `exceljs` | `4.4.0` | MIT | https://github.com/exceljs/exceljs |
| `docx` | `9.23.0` | MIT | https://github.com/dolanmiu/docx |
| `tailwindcss` | `4.3.5` | MIT | https://github.com/tailwindlabs/tailwindcss |
| `lucide-react` | `0.475.0` | ISC (sebagian Feather: MIT) | https://github.com/lucide-icons/lucide |
| Google Fonts (`Plus Jakarta Sans` & `JetBrains Mono`) | Webfont via `next/font/google` | SIL OFL 1.1 | https://fonts.google.com |

### Layanan API & Infrastruktur Eksternal (Terpisah dari Lisensi Pustaka)

| Layanan | Peran pada Aplikasi | Keterangan |
| :--- | :--- | :--- |
| **Google Gemini API (Google AI Studio)** | Inferensi *Interactions API* (`gemini-3.5-flash-lite`) | Opsional; tersedia *Mesin Lokal Deterministik* jika kunci API kosong, *Gabungan Gemini + Lokal* bila model berhenti dini/batas waktu, serta *Revisi Deterministik Lokal* saat revisi anggaran eksplisit. |
| **Resend Email HTTP API** | Pengiriman surel transaksional (`POST https://api.resend.com/emails`) | Menggunakan `Idempotency-Key` dan batas waktu 7 detik; alamat pemasok/pemilik bersifat sintetis (`@demo.kasstok.id`) dan pengiriman fisik hanya ke kotak uji *server* `RESEND_TEST_TO_EMAIL` atau mode `SIMULATED` (tidak ke pemasok nyata). |
| **Supabase PostgreSQL** | Penyimpanan *state* sesi *cloud* (`public.kasstok_app_state`) | Opsional untuk demo lokal; *server* memakai `SUPABASE_SERVICE_ROLE_KEY` tanpa *fallback* kunci `anon` untuk menulis. |
| **Vercel & GitHub** | *Hosting* produksi *serverless* dan repositori kode publik | Menggunakan paket *free tier*. |

---

## System Prerequisites

- **Node.js** versi `>= 22.0.0` (syarat `engines.node` dari `@google/genai` `3.12.0` dan `@supabase/supabase-js` `2.121.0` pada `package-lock.json`; diverifikasi pada Node.js `v24.21.0`)
- **npm** versi `>= 10.0.0` (gunakan `npm ci` untuk instalasi deterministik sesuai `package-lock.json`)
- *(Opsional)* **Google Gemini API Key** dari [Google AI Studio](https://aistudio.google.com/apikey)
- *(Opsional)* **Resend API Key** dari [resend.com/api-keys](https://resend.com/api-keys) dan kotak uji terkendali `RESEND_TEST_TO_EMAIL`
- *(Opsional)* Proyek **Supabase PostgreSQL** dengan `SUPABASE_SERVICE_ROLE_KEY` khusus *server*

---

## Environment Variables

Salin berkas `.env.example` menjadi `.env.local` pada direktori utama proyek *(jangan unggah `.env.local` atau nilai rahasia ke GitHub)*:

```env
# 1. Google Gemini API (Opsional; kosong = mode lokal deterministik)
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite

# 2. Resend Email API (Opsional; pengiriman fisik hanya ke RESEND_TEST_TO_EMAIL)
RESEND_API_KEY=
RESEND_FROM_EMAIL=KasStok <onboarding@resend.dev>
RESEND_TEST_TO_EMAIL=

# 3. Supabase PostgreSQL Cloud (Opsional untuk demo lokal; wajib Service Role Key di server)
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
```

### Setup Supabase, Mode Lokal, Retensi & Simulasi Demo

- **Tabel Runtime vs ERD:** Tabel *runtime* tunggal yang dibaca dan ditulis aplikasi adalah `public.kasstok_app_state`. Tabel relasional lain pada `supabase/schema.sql` merupakan skema ERD rancangan konseptual dan bukan jalur baca/tulis *runtime* saat ini.
- **Migrasi Wajib Supabase:** Pada proyek Supabase yang sudah ada, pemilik basis data wajib menjalankan `supabase/migrations/20270102_add_state_version_and_rls.sql` di SQL Editor Supabase. Migrasi ini menambahkan kolom `version BIGINT NOT NULL DEFAULT 0`, `expires_at TIMESTAMPTZ`, indeks kedaluwarsa, *Row Level Security* (RLS), serta mencabut hak akses `anon` dan `authenticated` agar akses hanya dilakukan *server* melalui `service_role`.
- **Mode Lokal & Retensi Tanpa *Cron*:** Jika `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` tidak diatur pada pengembangan lokal, aplikasi menyimpan JSON terpisah per sesi secara atomik di `.data/sessions/` dan melabeli mode penyimpanan secara eksplisit di antarmuka. Di lingkungan *serverless* Vercel tanpa Supabase, penyimpanan sementara `/tmp` tidak dijamin persisten antar *cold start*. Setiap pengunjung anonim memperoleh *cookie* `kasstok_sid` (`HttpOnly`, `SameSite=Lax`, `Secure` pada HTTPS, masa berlaku 7 hari). Baris kedaluwarsa dibersihkan secara oportunistik saat pembuatan sesi baru tanpa memerlukan *cron job* tambahan (tersedia pula kueri pembersihan manual pada berkas migrasi).
- **Simulasi Stok & Status Surel:** Dalam ruang lingkup demo, pembelian dan penerimaan stok disimulasikan langsung saat PO disetujui (bukan klaim barang sudah dikirim pemasok). Pengiriman surel tanpa `RESEND_API_KEY` atau `RESEND_TEST_TO_EMAIL` dicatat sebagai `SIMULATED` dan tidak disebut terkirim; respons HTTP 2xx dari Resend dicatat sebagai `ACCEPTED` (diterima penyedia).

---

## Getting Started

1. **Clone repositori ini:**
   ```bash
   git clone https://github.com/Rama-X2/kasstok-techleague.git
   cd kasstok-techleague
   ```
2. **Instal dependensi secara deterministik sesuai `package-lock.json`:**
   ```bash
   npm ci
   ```
3. **Konfigurasi *environment* (opsional):**
   ```bash
   cp .env.example .env.local
   ```
4. **Jalankan pemeriksaan tipe, tes regresi, dan *build* secara terpisah:**
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
   *(Catatan skrip: `npm run typecheck` menjalankan `tsc --noEmit`; `npm run lint` saat ini masih menjadi alias `tsc --noEmit` karena ESLint belum dipasang sebagai dependensi tambahan, sehingga pemeriksaan *bundling* dan validasi Next.js wajib dijalankan terpisah lewat `npm run build`. `npm test` menjalankan 16 tes regresi pada `tests/regression-p0-p1.test.ts` dan `tests/regression-p0-p2.test.ts`. Untuk pengujian HTTP lintas 13 route secara terisolasi tanpa cloud/email nyata, jalankan `KASSTOK_SMOKE_URL=http://127.0.0.1:3102 node tests/http-smoke.mjs` terhadap server produksi lokal dengan `KASSTOK_DISABLE_CLOUD=1`.)*
5. **Jalankan server pengembangan:**
   ```bash
   npm run dev
   ```
6. Buka `http://localhost:3000` pada peramban (*browser*).

---

## Usage Example

1. Buka **KasStok** di `https://kasstok-techleague.vercel.app` atau `http://localhost:3000` (langsung mendapat sesi demo terisolasi tanpa *login*).
2. **Alur Utama Pengadaan & Revisi Pemasok (`FAS-Pash-Htm`):**
   - Pada tab **Ringkasan & Agen AI**, gunakan tombol **Coba revisi pemasok** untuk mengisi contoh `Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000` di kotak instruksi (atau ketik sendiri; tombol **Audit semua stok** terpisah dan tidak menimpa teks yang sudah diketik), lalu klik **Jalankan Agen AI** -> agen memilih pemasok Bandung (`25 x Rp19.500 = Rp487.500`, MOQ 20, kirim 2 hari, plafon mengikat `Rp500.000`) dan menahan draf pada **Gerbang Persetujuan (HITL)**. Mengubah kuantitas menjadi `30` (`Rp585.000`) ditolak kebijakan karena melampaui plafon `Rp500.000`.
   - Masukkan `350000` pada kolom **Anggaran Revisi (Rp)** lalu klik **Revisi Ulang** -> Bandung (minimum `Rp390.000`) tersaring, sistem beralih ke Surabaya (MOQ 15, `17 x Rp20.500 = Rp348.500`, kirim 4 hari, cakupan sekitar 0,83 hari, risiko jeda sekitar 3,17 hari) dengan perbandingan plafon `Rp500.000 -> Rp350.000`. Mengubah kuantitas ke `18` (`Rp369.000`) ditolak dengan kelebihan `Rp19.000`; revisi lanjutan ke `300000` ditolak sebagai tidak layak sambil mempertahankan draf Surabaya.
   - Klik **Ubah Detail**, ubah kuantitas ke `15` (`Rp307.500`, sisa plafon `Rp42.500`), lalu klik **Setujui PO & Proses Surel** -> saldo kas menjadi `Rp8.142.500`, stok simulasi menjadi `21`, tercatat 1 PO dan 1 debit baru, serta bukti keputusan muncul dekat kartu untuk cetak PDF PO, pemantauan tujuan sintetis dan mode surel aktual (kotak uji *server* atau simulasi lokal), dan tautan ke **Riwayat audit demo**.
3. **Alur Buku Kas & Rekap Harian:**
   - Buka tab **Buku Kas & Rekap**, klik **Muat Contoh Data** (atau unduh & unggah ulang **Template Excel `.xlsx`**) -> klik **Hitung Kalkulasi** (`17` unit, omzet `Rp1.298.000`, HPP standar `Rp682.000`, laba kotor `Rp616.000`, margin `47,5%`, arus kas bersih `Rp1.173.000`, plus saldo proyeksi dan selisih cadangan) -> klik **Bukukan ke Buku Kas & Kurangi Stok** -> saldo menjadi `Rp9.623.000` pada *seed* awal. Bila rekap menurunkan saldo proyeksi di bawah cadangan kas aman, sistem meminta konfirmasi eksplisit sebelum pembukuan.
4. **Panel Chat & Dokumen Laporan:**
   - Klik tombol **Tanya AI** / **AI** pada *header* (tersedia di kelima tab) untuk menanyakan jumlah pesanan sintetis (`14` order, `11` kode pembeli pada *seed* awal) atau menyusun laporan siap cetak **PDF**, **Excel (`.xlsx`)**, **Word (`.docx`)**, dan **CSV**.

---

## Demo Credentials

Aplikasi dirancang **tanpa hambatan *login* (*Zero-Auth Friction*)** namun menjaga **isolasi sesi per pengunjung**:

- **Sesi Demo Terisolasi:** Setiap peramban otomatis memperoleh *cookie* sesi acak (`kasstok_sid`) yang terpisah pada profil `Pemilik Toko (Demo)` (*Toko Berkah Nusantara*).
- **Data Uji & Privasi:** 100% menggunakan **data sintetis/fiktif** (13 SKU produk, 14 pesanan pembeli anonim `CUST-001`..`CUST-011`, 3 pemasok B2B `@demo.kasstok.id`, alamat tampilan notifikasi `owner.demo@demo.kasstok.id`, tanpa data pribadi nyata atau kredensial *login*).
- **Kebijakan Mode Demo:** `maxAutoSpendRp` berlaku sebagai **ambang eskalasi risiko** (seluruh aksi kritis tetap wajib HITL; nilai PO di atas ambang mewajibkan konfirmasi risiko ekstra yang terikat ke nilai, versi, dan draf serta kedaluwarsa bila diedit, tanpa menghapus batas keras plafon, cadangan kas, atau MOQ), `maxAutoDiscountPercent` berlaku sebagai **plafon keras promo mode demo** (wajib di atas HPP dan diverifikasi ulang saat edit produk/batas kendali/penjualan), dan otorisasi surel HITL aktif permanen.
- **Reset Pengujian:** Klik tombol **`Reset Data Simulasi`** di bagian bawah *sidebar* kapan saja untuk mengembalikan hanya sesi aktif Anda ke saldo awal `Rp8.450.000` tanpa memengaruhi sesi pengunjung lain.

---

## License & Acknowledgments

- **Lisensi Proyek:** Proyek ini dilisensikan di bawah **MIT License** (lihat berkas `LICENSE`) - Hak Kekayaan Intelektual milik **Tim Malas Ngoding**.
- **Pemberitahuan Lisensi Pihak Ketiga (*Third-Party Notices*):**
  - Pustaka berlisensi **MIT**: `next`, `react`, `react-dom`, `@supabase/supabase-js`, `exceljs`, `docx`, `tailwindcss` (hak cipta masing-masing pemilik proyek sumber terbuka terkait).
  - Pustaka berlisensi **Apache-2.0**: `@google/genai`, `typescript` (didistribusikan sesuai syarat Apache License 2.0).
  - Pustaka berlisensi **ISC / MIT**: `lucide-react` - *Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022 (ISC).*
  - Tipografi berlisensi **SIL Open Font License 1.1 (OFL)**: *Plus Jakarta Sans* (Tokotype) dan *JetBrains Mono* (JetBrains s.r.o.), dimuat melalui `next/font/google`.
- **Deklarasi Pemanfaatan Alat Bantu AI (Sesuai Ketentuan Orisinalitas Tech League 2026):** Dalam pengembangan, pengujian, dan audit proyek ini, Tim Malas Ngoding menggunakan bantuan alat AI secara terbuka, mencakup audit rancangan/risiko melalui **ChatGPT/Codex** serta bantuan *debugging*, *refactoring*, pengujian otomatis, penyempurnaan antarmuka, dan dokumentasi melalui **Google Antigravity** dan **Google Gemini**. Penetapan aturan bisnis UMKM, arsitektur utama, penelaahan seluruh perubahan kode, serta verifikasi dan reproduksi akhir dilakukan oleh anggota Tim Malas Ngoding.
