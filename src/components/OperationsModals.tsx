"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import { Product, Supplier } from "@/types/kasstok";

interface AddProductModalProps {
  suppliers: Supplier[];
  onClose: () => void;
  onSubmit: (data: {
    sku: string;
    name: string;
    category: string;
    currentStock: number;
    reorderPoint: number;
    optimalStock: number;
    dailySalesVelocity: number;
    costPriceRp: number;
    sellingPriceRp: number;
    unit: string;
    supplierId: string;
  }) => Promise<void>;
}

export function AddProductModal({
  suppliers,
  onClose,
  onSubmit,
}: AddProductModalProps) {
  const [sku, setSku] = useState(
    () => `UMK-${String(Math.floor(100 + Math.random() * 899))}`
  );
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Fashion Muslim");
  const [currentStock, setCurrentStock] = useState(5);
  const [reorderPoint, setReorderPoint] = useState(15);
  const [optimalStock, setOptimalStock] = useState(40);
  const [dailySalesVelocity, setDailySalesVelocity] = useState(3);
  const [costPriceRp, setCostPriceRp] = useState(45000);
  const [sellingPriceRp, setSellingPriceRp] = useState(89000);
  const [unit, setUnit] = useState("pcs");
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || "");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku.trim() || !name.trim()) return;
    setSaving(true);
    try {
      await onSubmit({
        sku,
        name,
        category,
        currentStock,
        reorderPoint,
        optimalStock,
        dailySalesVelocity,
        costPriceRp,
        sellingPriceRp,
        unit,
        supplierId,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Tambah Barang Baru ke Gudang
            </h3>
            <p className="text-[11px] text-slate-500">
              Jika stok awal di bawah batas minimal (ROP), Agen AI langsung dapat memproses restock &amp; email Resend.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block font-semibold text-slate-700">Kode SKU</label>
              <input
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700">
                Nama Produk
              </label>
              <input
                required
                placeholder="Misal: Mukena Travel Parasut Korea (Navy)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <label className="block font-semibold text-slate-700">Kategori</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 focus:border-blue-600 focus:outline-none"
              >
                <option>Fashion Muslim</option>
                <option>Fashion Wanita</option>
                <option>Kebutuhan Rumah</option>
                <option>Aksesoris Gadget</option>
                <option>Tas &amp; Aksesoris</option>
                <option>Produk Kuliner/UMKM</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700">Satuan</label>
              <input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block font-semibold text-slate-700">
                Pemasok Utama
              </label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 focus:border-blue-600 focus:outline-none"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
            <div>
              <label className="block font-semibold text-slate-700">Stok Awal</label>
              <input
                type="number"
                min={0}
                value={currentStock}
                onChange={(e) => setCurrentStock(Number(e.target.value || 0))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Min (ROP)
              </label>
              <input
                type="number"
                min={1}
                value={reorderPoint}
                onChange={(e) => setReorderPoint(Number(e.target.value || 1))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">Optimal</label>
              <input
                type="number"
                min={5}
                value={optimalStock}
                onChange={(e) => setOptimalStock(Number(e.target.value || 10))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Jual / Hari
              </label>
              <input
                type="number"
                step="0.5"
                min={0}
                value={dailySalesVelocity}
                onChange={(e) =>
                  setDailySalesVelocity(Number(e.target.value || 0))
                }
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <div>
              <label className="block font-semibold text-slate-700">
                Harga Modal / HPP (Rp)
              </label>
              <input
                type="number"
                step={1000}
                min={1000}
                value={costPriceRp}
                onChange={(e) => setCostPriceRp(Number(e.target.value || 0))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Harga Jual Etalase (Rp)
              </label>
              <input
                type="number"
                step={1000}
                min={1000}
                value={sellingPriceRp}
                onChange={(e) => setSellingPriceRp(Number(e.target.value || 0))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan Barang ke Gudang"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface EditProductModalProps {
  product: Product;
  onClose: () => void;
  onSubmit: (data: {
    productId: string;
    name: string;
    category: string;
    reorderPoint: number;
    optimalStock: number;
    dailySalesVelocity: number;
    costPriceRp: number;
    sellingPriceRp: number;
    unit: string;
  }) => Promise<void>;
}

export function EditProductModal({
  product,
  onClose,
  onSubmit,
}: EditProductModalProps) {
  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.category);
  const [reorderPoint, setReorderPoint] = useState(product.reorderPoint);
  const [optimalStock, setOptimalStock] = useState(product.optimalStock);
  const [dailySalesVelocity, setDailySalesVelocity] = useState(
    product.dailySalesVelocity
  );
  const [costPriceRp, setCostPriceRp] = useState(product.costPriceRp);
  const [sellingPriceRp, setSellingPriceRp] = useState(product.sellingPriceRp);
  const [unit, setUnit] = useState(product.unit);
  const [saving, setSaving] = useState(false);

  const estMarginPct =
    sellingPriceRp > 0
      ? Math.round(((sellingPriceRp - costPriceRp) / sellingPriceRp) * 100)
      : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSubmit({
        productId: product.id,
        name,
        category,
        reorderPoint,
        optimalStock,
        dailySalesVelocity,
        costPriceRp,
        sellingPriceRp,
        unit,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Edit Detail Produk Gudang
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Kode SKU: <span className="font-mono font-semibold text-blue-700">{product.sku}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-xs">
          <div>
            <label className="block font-semibold text-slate-700">
              Nama Produk
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700">
                Kategori
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option>Fashion Muslim</option>
                <option>Fashion Wanita</option>
                <option>Kebutuhan Rumah</option>
                <option>Aksesoris Gadget</option>
                <option>Tas &amp; Aksesoris</option>
                <option>Produk Kuliner/UMKM</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700">Satuan</label>
              <input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 tabular-nums">
            <div>
              <label className="block font-semibold text-slate-700">
                Min ROP
              </label>
              <input
                type="number"
                min={1}
                value={reorderPoint}
                onChange={(e) => setReorderPoint(Number(e.target.value || 1))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Stok Optimal
              </label>
              <input
                type="number"
                min={5}
                value={optimalStock}
                onChange={(e) => setOptimalStock(Number(e.target.value || 10))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Laju / Hari
              </label>
              <input
                type="number"
                step="0.5"
                min={0}
                value={dailySalesVelocity}
                onChange={(e) =>
                  setDailySalesVelocity(Number(e.target.value || 0))
                }
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <div>
              <label className="block font-semibold text-slate-700">
                Harga Modal / HPP (Rp)
              </label>
              <input
                type="number"
                step={1000}
                min={1000}
                value={costPriceRp}
                onChange={(e) => setCostPriceRp(Number(e.target.value || 0))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Harga Jual Etalase (Rp)
              </label>
              <input
                type="number"
                step={1000}
                min={1000}
                value={sellingPriceRp}
                onChange={(e) => setSellingPriceRp(Number(e.target.value || 0))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-blue-100 bg-blue-50/70 px-3.5 py-2 text-[11px] text-blue-900 tabular-nums">
            <span>Estimasi Margin Kotor per Unit</span>
            <strong className={estMarginPct < 15 ? "text-rose-700" : "text-blue-700"}>
              {estMarginPct}% (Rp{Math.max(0, sellingPriceRp - costPriceRp).toLocaleString("id-ID")})
            </strong>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface StockActionModalProps {
  product: Product;
  onClose: () => void;
  onSubmit: (data: {
    productId: string;
    mode: "RECORD_SALE" | "SET_STOCK" | "RESTOCK_MANUAL";
    quantity: number;
    channel: string;
  }) => Promise<void>;
}

export function StockActionModal({
  product,
  onClose,
  onSubmit,
}: StockActionModalProps) {
  const [mode, setMode] = useState<"RECORD_SALE" | "RESTOCK_MANUAL" | "SET_STOCK">(
    "RECORD_SALE"
  );
  const [quantity, setQuantity] = useState(
    Math.max(1, Math.min(product.currentStock, Math.max(1, product.currentStock - product.reorderPoint + 3)))
  );
  const [channel, setChannel] = useState("Shopee Mall UMKM");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit({
        productId: product.id,
        mode,
        quantity,
        channel,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Catat Penjualan / Ubah Stok Gudang
            </h3>
            <p className="text-[11px] text-slate-500">
              {product.name} (Stok saat ini: <strong>{product.currentStock}</strong> | Min ROP: {product.reorderPoint})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-xs">
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
            {(
              [
                ["RECORD_SALE", "Catat Terjual"],
                ["RESTOCK_MANUAL", "Stok Masuk"],
                ["SET_STOCK", "Atur Stok"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMode(k)}
                className={`rounded-lg py-1.5 font-semibold transition ${
                  mode === k
                    ? "bg-white text-blue-700 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div>
            <label className="block font-semibold text-slate-700">
              {mode === "RECORD_SALE"
                ? `Jumlah Terjual (${product.unit})`
                : mode === "RESTOCK_MANUAL"
                  ? `Jumlah Stok Masuk (${product.unit})`
                  : `Set Total Stok Baru (${product.unit})`}
            </label>
            <input
              type="number"
              min={mode === "SET_STOCK" ? 0 : 1}
              max={mode === "RECORD_SALE" ? Math.max(1, product.currentStock) : 999}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value || 0))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold tabular-nums focus:border-blue-600 focus:outline-none"
            />
            {mode === "RECORD_SALE" && (
              <p className="mt-1 text-[11px] text-slate-500">
                Stok berkurang, order pembeli baru tercatat, &amp; pendapatan masuk ke Saldo Kas. Jika stok turun &le; {product.reorderPoint}, peringatan Agen AI langsung muncul!
              </p>
            )}
          </div>

          {mode === "RECORD_SALE" && (
            <div>
              <label className="block font-semibold text-slate-700">
                Kanal Penjualan
              </label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 focus:border-blue-600 focus:outline-none"
              >
                <option>Shopee Mall UMKM</option>
                <option>Tokopedia</option>
                <option>TikTok Shop</option>
                <option>WhatsApp / Kasir Toko</option>
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Memproses..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AddSupplierModalProps {
  onClose: () => void;
  onSubmit: (data: {
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
  }) => Promise<void>;
}

export function AddSupplierModal({ onClose, onSubmit }: AddSupplierModalProps) {
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bandung");
  const [email, setEmail] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState(2);
  const [paymentTerms, setPaymentTerms] = useState("Transfer Lunas / Tempo 7 Hari");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setSaving(true);
    try {
      await onSubmit({
        name,
        city,
        email,
        leadTimeDays,
        paymentTerms,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Tambah Mitra Pemasok B2B
            </h3>
            <p className="text-[11px] text-slate-500">
              Alamat email pemasok akan digunakan saat pengiriman PO melalui Resend API.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-5 text-xs">
          <div>
            <label className="block font-semibold text-slate-700">
              Nama Perusahaan / Pemasok
            </label>
            <input
              required
              placeholder="Misal: PT Tekstil Prima Sukabumi"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700">Kota</label>
              <input
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Estimasi Kirim (Hari)
              </label>
              <input
                type="number"
                min={1}
                max={30}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(Number(e.target.value || 1))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700">
              Email Penerima PO (Resend)
            </label>
            <input
              required
              type="email"
              placeholder="order@supplier-demo.id"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700">
              Syarat Pembayaran
            </label>
            <input
              value={paymentTerms}
              onChange={(e) => setPaymentTerms(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan Pemasok"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AddCashModalProps {
  onClose: () => void;
  onSubmit: (data: {
    type: "IN" | "OUT";
    category: string;
    amountRp: number;
    description: string;
  }) => Promise<void>;
}

export function AddCashModal({ onClose, onSubmit }: AddCashModalProps) {
  const [type, setType] = useState<"IN" | "OUT">("IN");
  const [category, setCategory] = useState("Pencairan Marketplace");
  const [amountRp, setAmountRp] = useState(1500000);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ type, category, amountRp, description });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <h3 className="text-sm font-bold text-slate-900">
            Catat Transaksi Kas Toko
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-5 text-xs">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setType("IN")}
              className={`rounded-lg py-1.5 font-semibold ${
                type === "IN"
                  ? "bg-white text-blue-700 shadow-2xs"
                  : "text-slate-500"
              }`}
            >
              Kas Masuk (+)
            </button>
            <button
              type="button"
              onClick={() => setType("OUT")}
              className={`rounded-lg py-1.5 font-semibold ${
                type === "OUT"
                  ? "bg-white text-rose-700 shadow-2xs"
                  : "text-slate-500"
              }`}
            >
              Kas Keluar (-)
            </button>
          </div>

          <div>
            <label className="block font-semibold text-slate-700">Nominal (Rp)</label>
            <input
              type="number"
              step={50000}
              min={1000}
              value={amountRp}
              onChange={(e) => setAmountRp(Number(e.target.value || 0))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700">Kategori</label>
            <input
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700">Keterangan</label>
            <input
              placeholder="Misal: Settlement Shopee minggu ini / biaya sewa gudang"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan Transaksi Kas"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface QuickSaleModalProps {
  products: Product[];
  onClose: () => void;
  onSubmit: (data: {
    productId: string;
    mode: "RECORD_SALE";
    quantity: number;
    channel: string;
  }) => Promise<void>;
}

export function QuickSaleModal({
  products,
  onClose,
  onSubmit,
}: QuickSaleModalProps) {
  const availableProducts = products.filter((p) => p.currentStock > 0);
  const [productId, setProductId] = useState(availableProducts[0]?.id || "");
  const [quantity, setQuantity] = useState(1);
  const [channel, setChannel] = useState("Shopee Mall UMKM");
  const [saving, setSaving] = useState(false);

  const selected = availableProducts.find((p) => p.id === productId);
  const effectiveUnitPrice = selected
    ? Math.round(
        selected.sellingPriceRp * (1 - selected.activeDiscountPercent / 100)
      )
    : 0;
  const estTotalRp = effectiveUnitPrice * quantity;
  const projectedStock = selected
    ? Math.max(0, selected.currentStock - quantity)
    : 0;
  const willDropLow = selected ? projectedStock <= selected.reorderPoint : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || quantity < 1) return;
    setSaving(true);
    try {
      await onSubmit({
        productId: selected.id,
        mode: "RECORD_SALE",
        quantity: Math.min(selected.currentStock, quantity),
        channel,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Catat Penjualan / Pesanan Pembeli
            </h3>
            <p className="text-[11px] text-slate-500">
              Otomatis potong stok, tambah Kas Masuk, dan rekam order pembeli.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-xs">
          <div>
            <label className="block font-semibold text-slate-700">
              Pilih Produk yang Dibeli
            </label>
            <select
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setQuantity(1);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {availableProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Stok {p.currentStock} {p.unit})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700">
                Jumlah Beli ({selected?.unit || "pcs"})
              </label>
              <input
                type="number"
                min={1}
                max={selected?.currentStock || 1}
                value={quantity}
                onChange={(e) =>
                  setQuantity(
                    Math.max(
                      1,
                      Math.min(
                        selected?.currentStock || 1,
                        Number(e.target.value || 1)
                      )
                    )
                  )
                }
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-bold tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Kanal Penjualan
              </label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 focus:border-blue-600 focus:outline-none"
              >
                <option>Shopee Mall UMKM</option>
                <option>Tokopedia</option>
                <option>TikTok Shop</option>
                <option>WhatsApp / Kasir Toko</option>
              </select>
            </div>
          </div>

          {selected && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 tabular-nums">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span>Harga Satuan ({selected.sku})</span>
                <span className="font-semibold text-slate-900">
                  Rp{effectiveUnitPrice.toLocaleString("id-ID")}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-xs font-extrabold text-blue-700">
                <span>Total Masuk ke Buku Kas</span>
                <span>+Rp{estTotalRp.toLocaleString("id-ID")}</span>
              </div>
              <div className="mt-1.5 border-t border-blue-200/70 pt-1.5 text-[11px] text-slate-600">
                Sisa stok setelah terjual:{" "}
                <strong
                  className={willDropLow ? "text-rose-700" : "text-slate-900"}
                >
                  {projectedStock} {selected.unit}
                </strong>{" "}
                (min ROP {selected.reorderPoint})
                {willDropLow && (
                  <span className="ml-1 font-semibold text-rose-700">
                    - Memicu peringatan proaktif Agen AI!
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving || !selected}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Mencatat..." : "Simpan Penjualan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface EditSupplierModalProps {
  supplier: Supplier;
  onClose: () => void;
  onSubmit: (data: {
    supplierId: string;
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
  }) => Promise<void>;
}

export function EditSupplierModal({
  supplier,
  onClose,
  onSubmit,
}: EditSupplierModalProps) {
  const [name, setName] = useState(supplier.name);
  const [city, setCity] = useState(supplier.city);
  const [email, setEmail] = useState(supplier.email);
  const [leadTimeDays, setLeadTimeDays] = useState(supplier.leadTimeDays);
  const [paymentTerms, setPaymentTerms] = useState(supplier.paymentTerms);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setSaving(true);
    try {
      await onSubmit({
        supplierId: supplier.id,
        name,
        city,
        email,
        leadTimeDays,
        paymentTerms,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Edit Data Mitra Pemasok B2B
            </h3>
            <p className="font-mono text-[11px] text-slate-500">
              {supplier.id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-5 text-xs">
          <div>
            <label className="block font-semibold text-slate-700">
              Nama Perusahaan / Pemasok
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700">Kota</label>
              <input
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700">
                Estimasi Kirim (Hari)
              </label>
              <input
                type="number"
                min={1}
                max={30}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(Number(e.target.value || 1))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700">
              Email Penerima PO (Resend)
            </label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700">
              Syarat Pembayaran
            </label>
            <input
              value={paymentTerms}
              onChange={(e) => setPaymentTerms(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
