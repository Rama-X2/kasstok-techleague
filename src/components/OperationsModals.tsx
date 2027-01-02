"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { Product, Supplier } from "@/types/kasstok";

export interface ModalSubmitResult {
  ok: boolean;
  error?: string;
}

interface ModalShellProps {
  title: string;
  subtitle?: React.ReactNode;
  maxWidthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}

function ModalShell({
  title,
  subtitle,
  maxWidthClass = "max-w-md",
  onClose,
  children,
}: ModalShellProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    openerRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = setTimeout(() => {
      const firstInput = dialogRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])'
      );
      firstInput?.focus();
    }, 20);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      openerRef.current?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
      <div
        className="fixed inset-0"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`relative z-10 flex max-h-[90dvh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-2xl border border-[#D7E0EB] bg-white shadow-2xl`}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#D7E0EB] bg-[#F8FAFC] px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-base font-bold leading-snug text-[#0F172A]"
            >
              {title}
            </h2>
            {subtitle && (
              <div className="mt-0.5 text-xs text-[#475569]">{subtitle}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Tutup dialog ${title}`}
            className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg text-[#475569] hover:bg-slate-200/70 hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

function ModalInlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs font-medium text-[#B91C1C]"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="break-words">{message}</span>
    </div>
  );
}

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
  }) => Promise<ModalSubmitResult>;
}

export function AddProductModal({
  suppliers,
  onClose,
  onSubmit,
}: AddProductModalProps) {
  const idPrefix = useId();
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
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!sku.trim() || !name.trim()) {
      setFormError("Kode SKU dan nama produk wajib diisi.");
      return;
    }
    setSaving(true);
    try {
      const res = await onSubmit({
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
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal menambah produk.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Tambah Barang Baru ke Gudang"
      subtitle="Jika stok awal di bawah batas minimal (ROP), produk otomatis muncul pada daftar stok menipis."
      maxWidthClass="max-w-lg"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor={`${idPrefix}-sku`}
              className="block font-semibold text-[#0F172A]"
            >
              Kode SKU
            </label>
            <input
              id={`${idPrefix}-sku`}
              required
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 font-mono text-sm text-[#0F172A]"
            />
          </div>
          <div className="sm:col-span-2">
            <label
              htmlFor={`${idPrefix}-name`}
              className="block font-semibold text-[#0F172A]"
            >
              Nama Produk
            </label>
            <input
              id={`${idPrefix}-name`}
              required
              placeholder="Misal: Mukena Travel Parasut Korea (Navy)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor={`${idPrefix}-cat`}
              className="block font-semibold text-[#0F172A]"
            >
              Kategori
            </label>
            <select
              id={`${idPrefix}-cat`}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] bg-white px-2.5 py-2 text-sm text-[#0F172A]"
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
            <label
              htmlFor={`${idPrefix}-unit`}
              className="block font-semibold text-[#0F172A]"
            >
              Satuan
            </label>
            <input
              id={`${idPrefix}-unit`}
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label
              htmlFor={`${idPrefix}-sup`}
              className="block font-semibold text-[#0F172A]"
            >
              Pemasok Utama
            </label>
            <select
              id={`${idPrefix}-sup`}
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] bg-white px-2.5 py-2 text-sm text-[#0F172A]"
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
            <label
              htmlFor={`${idPrefix}-stock`}
              className="block font-semibold text-[#0F172A]"
            >
              Stok Awal
            </label>
            <input
              id={`${idPrefix}-stock`}
              type="number"
              min={0}
              value={currentStock}
              onChange={(e) => setCurrentStock(Number(e.target.value || 0))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-rop`}
              className="block font-semibold text-[#0F172A]"
            >
              Min (ROP)
            </label>
            <input
              id={`${idPrefix}-rop`}
              type="number"
              min={1}
              value={reorderPoint}
              onChange={(e) => setReorderPoint(Number(e.target.value || 1))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-opt`}
              className="block font-semibold text-[#0F172A]"
            >
              Optimal
            </label>
            <input
              id={`${idPrefix}-opt`}
              type="number"
              min={5}
              value={optimalStock}
              onChange={(e) => setOptimalStock(Number(e.target.value || 10))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-vel`}
              className="block font-semibold text-[#0F172A]"
            >
              Jual / Hari
            </label>
            <input
              id={`${idPrefix}-vel`}
              type="number"
              step="0.5"
              min={0}
              value={dailySalesVelocity}
              onChange={(e) =>
                setDailySalesVelocity(Number(e.target.value || 0))
              }
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 tabular-nums">
          <div>
            <label
              htmlFor={`${idPrefix}-cost`}
              className="block font-semibold text-[#0F172A]"
            >
              Harga Modal / HPP (Rp)
            </label>
            <input
              id={`${idPrefix}-cost`}
              type="number"
              step={1000}
              min={1000}
              value={costPriceRp}
              onChange={(e) => setCostPriceRp(Number(e.target.value || 0))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-sell`}
              className="block font-semibold text-[#0F172A]"
            >
              Harga Jual Etalase (Rp)
            </label>
            <input
              id={`${idPrefix}-sell`}
              type="number"
              step={1000}
              min={1000}
              value={sellingPriceRp}
              onChange={(e) => setSellingPriceRp(Number(e.target.value || 0))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : "Simpan Barang ke Gudang"}
          </button>
        </div>
      </form>
    </ModalShell>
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
    endActivePromo?: boolean;
  }) => Promise<ModalSubmitResult>;
}

export function EditProductModal({
  product,
  onClose,
  onSubmit,
}: EditProductModalProps) {
  const idPrefix = useId();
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
  const [activeDiscountPct, setActiveDiscountPct] = useState(
    product.activeDiscountPercent
  );
  const [saving, setSaving] = useState(false);
  const [endingPromo, setEndingPromo] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const effectivePromoPriceRp =
    activeDiscountPct > 0
      ? Math.round(sellingPriceRp * (1 - activeDiscountPct / 100))
      : sellingPriceRp;
  const promoViolatesHpp =
    activeDiscountPct > 0 && effectivePromoPriceRp <= costPriceRp;

  const unitProfitRp = effectivePromoPriceRp - costPriceRp;
  const estMarginPct =
    effectivePromoPriceRp > 0
      ? Number(((unitProfitRp / effectivePromoPriceRp) * 100).toFixed(1))
      : 0;

  const handleEndPromoExplicitly = async () => {
    setFormError(null);
    setEndingPromo(true);
    try {
      const res = await onSubmit({
        productId: product.id,
        name: product.name,
        category: product.category,
        reorderPoint: product.reorderPoint,
        optimalStock: product.optimalStock,
        dailySalesVelocity: product.dailySalesVelocity,
        costPriceRp: product.costPriceRp,
        sellingPriceRp: product.sellingPriceRp,
        unit: product.unit,
        endActivePromo: true,
      });
      if (res.ok) {
        setActiveDiscountPct(0);
      } else {
        setFormError(res.error || "Gagal mengakhiri promo aktif.");
      }
    } finally {
      setEndingPromo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError("Nama produk wajib diisi.");
      return;
    }
    if (promoViolatesHpp) {
      setFormError(
        `Promo aktif ${activeDiscountPct}% menghasilkan harga promo Rp${effectivePromoPriceRp.toLocaleString("id-ID")} yang <= HPP Rp${costPriceRp.toLocaleString("id-ID")}. Akhiri promo aktif secara eksplisit terlebih dahulu.`
      );
      return;
    }
    setSaving(true);
    try {
      const res = await onSubmit({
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
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal menyimpan perubahan produk.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Edit Detail Produk Gudang"
      subtitle={
        <>
          Kode SKU:{" "}
          <span className="font-mono font-semibold text-[#1D4ED8]">
            {product.sku}
          </span>
        </>
      }
      maxWidthClass="max-w-lg"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div>
          <label
            htmlFor={`${idPrefix}-name`}
            className="block font-semibold text-[#0F172A]"
          >
            Nama Produk
          </label>
          <input
            id={`${idPrefix}-name`}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${idPrefix}-cat`}
              className="block font-semibold text-[#0F172A]"
            >
              Kategori
            </label>
            <select
              id={`${idPrefix}-cat`}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] bg-white px-2.5 py-2 text-sm text-[#0F172A]"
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
            <label
              htmlFor={`${idPrefix}-unit`}
              className="block font-semibold text-[#0F172A]"
            >
              Satuan
            </label>
            <input
              id={`${idPrefix}-unit`}
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 tabular-nums">
          <div>
            <label
              htmlFor={`${idPrefix}-rop`}
              className="block font-semibold text-[#0F172A]"
            >
              Min ROP
            </label>
            <input
              id={`${idPrefix}-rop`}
              type="number"
              min={1}
              value={reorderPoint}
              onChange={(e) => setReorderPoint(Number(e.target.value || 1))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-opt`}
              className="block font-semibold text-[#0F172A]"
            >
              Stok Optimal
            </label>
            <input
              id={`${idPrefix}-opt`}
              type="number"
              min={5}
              value={optimalStock}
              onChange={(e) => setOptimalStock(Number(e.target.value || 10))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-vel`}
              className="block font-semibold text-[#0F172A]"
            >
              Laju / Hari
            </label>
            <input
              id={`${idPrefix}-vel`}
              type="number"
              step="0.5"
              min={0}
              value={dailySalesVelocity}
              onChange={(e) =>
                setDailySalesVelocity(Number(e.target.value || 0))
              }
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-2.5 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 tabular-nums">
          <div>
            <label
              htmlFor={`${idPrefix}-cost`}
              className="block font-semibold text-[#0F172A]"
            >
              Harga Modal / HPP (Rp)
            </label>
            <input
              id={`${idPrefix}-cost`}
              type="number"
              step={1000}
              min={1000}
              value={costPriceRp}
              onChange={(e) => setCostPriceRp(Number(e.target.value || 0))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-sell`}
              className="block font-semibold text-[#0F172A]"
            >
              Harga Jual Etalase (Rp)
            </label>
            <input
              id={`${idPrefix}-sell`}
              type="number"
              step={1000}
              min={1000}
              value={sellingPriceRp}
              onChange={(e) => setSellingPriceRp(Number(e.target.value || 0))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-semibold text-[#0F172A]"
            />
          </div>
        </div>

        {activeDiscountPct > 0 && (
          <div
            className={`rounded-xl border p-3 text-xs tabular-nums ${
              promoViolatesHpp
                ? "border-rose-300 bg-rose-50 text-[#B91C1C]"
                : "border-amber-300 bg-amber-50 text-[#92400E]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Promo aktif -{activeDiscountPct}%</strong> &rarr; harga
                promo{" "}
                <strong className="whitespace-nowrap">
                  Rp{effectivePromoPriceRp.toLocaleString("id-ID")}
                </strong>
                {promoViolatesHpp && (
                  <span>
                    {" "}
                    (melanggar HPP Rp{costPriceRp.toLocaleString("id-ID")})
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={endingPromo || saving}
                onClick={handleEndPromoExplicitly}
                className="min-h-[36px] rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-xs font-bold text-[#92400E] hover:bg-amber-100 disabled:opacity-50"
              >
                {endingPromo ? "Mengakhiri..." : "Akhiri Promo Aktif Dulu"}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-[#EFF6FF] px-3.5 py-2.5 text-xs text-[#0F172A] tabular-nums">
          <span>
            Estimasi margin kotor{" "}
            {activeDiscountPct > 0 ? `(setelah promo -${activeDiscountPct}%)` : "(HPP standar)"}
          </span>
          <strong
            className={
              unitProfitRp <= 0
                ? "text-[#B91C1C]"
                : estMarginPct < 15
                  ? "text-[#92400E]"
                  : "text-[#047857]"
            }
          >
            {estMarginPct}% ({unitProfitRp < 0 ? "-" : ""}Rp
            {Math.abs(unitProfitRp).toLocaleString("id-ID")})
          </strong>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || endingPromo || promoViolatesHpp}
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : "Simpan Perubahan"}
          </button>
        </div>
      </form>
    </ModalShell>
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
  }) => Promise<ModalSubmitResult>;
}

export function StockActionModal({
  product,
  onClose,
  onSubmit,
}: StockActionModalProps) {
  const idPrefix = useId();
  const [mode, setMode] = useState<
    "RECORD_SALE" | "RESTOCK_MANUAL" | "SET_STOCK"
  >("RECORD_SALE");
  const [quantity, setQuantity] = useState(
    Math.max(
      1,
      Math.min(
        Math.max(1, product.currentStock),
        Math.max(1, product.currentStock - product.reorderPoint + 3)
      )
    )
  );
  const [channel, setChannel] = useState("Shopee Mall UMKM");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const res = await onSubmit({
        productId: product.id,
        mode,
        quantity,
        channel,
      });
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal memperbarui stok.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Catat Penjualan / Ubah Stok Gudang"
      subtitle={
        <>
          {product.name} (Stok saat ini:{" "}
          <strong>{product.currentStock}</strong> | Min ROP:{" "}
          {product.reorderPoint})
        </>
      }
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#F4F7FB] p-1">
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
              onClick={() => {
                setMode(k);
                setFormError(null);
              }}
              className={`min-h-[38px] rounded-lg px-2 py-1.5 font-semibold ${
                mode === k
                  ? "bg-white text-[#1D4ED8] shadow-xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-qty`}
            className="block font-semibold text-[#0F172A]"
          >
            {mode === "RECORD_SALE"
              ? `Jumlah Terjual (${product.unit})`
              : mode === "RESTOCK_MANUAL"
                ? `Jumlah Stok Masuk (${product.unit})`
                : `Atur Total Stok Baru (${product.unit})`}
          </label>
          <input
            id={`${idPrefix}-qty`}
            type="number"
            min={mode === "SET_STOCK" ? 0 : 1}
            max={10000}
            value={quantity}
            onChange={(e) => setQuantity(Number(e.target.value || 0))}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-bold text-[#0F172A] tabular-nums"
          />
          {mode === "RECORD_SALE" && (
            <p className="mt-1 text-xs text-[#475569]">
              Stok berkurang, pesanan sintetis tercatat, dan pendapatan masuk ke
              Saldo Kas.
            </p>
          )}
        </div>

        {mode === "RECORD_SALE" && (
          <div>
            <label
              htmlFor={`${idPrefix}-ch`}
              className="block font-semibold text-[#0F172A]"
            >
              Kanal Penjualan
            </label>
            <select
              id={`${idPrefix}-ch`}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              <option>Shopee Mall UMKM</option>
              <option>Tokopedia</option>
              <option>TikTok Shop</option>
              <option>WhatsApp / Kasir Toko</option>
            </select>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Memproses..." : "Simpan Perubahan"}
          </button>
        </div>
      </form>
    </ModalShell>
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
  }) => Promise<ModalSubmitResult>;
}

export function AddSupplierModal({ onClose, onSubmit }: AddSupplierModalProps) {
  const idPrefix = useId();
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bandung");
  const [email, setEmail] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState(2);
  const [paymentTerms, setPaymentTerms] = useState(
    "Transfer Lunas / Tempo 7 Hari"
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !email.trim()) {
      setFormError("Nama pemasok dan email sintetis wajib diisi.");
      return;
    }
    setSaving(true);
    try {
      const res = await onSubmit({
        name,
        city,
        email,
        leadTimeDays,
        paymentTerms,
      });
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal menambah pemasok.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Tambah Mitra Pemasok B2B"
      subtitle="Gunakan email tampilan sintetis berdomain @demo.kasstok.id."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div>
          <label
            htmlFor={`${idPrefix}-name`}
            className="block font-semibold text-[#0F172A]"
          >
            Nama Perusahaan / Pemasok
          </label>
          <input
            id={`${idPrefix}-name`}
            required
            placeholder="Misal: PT Tekstil Prima Sukabumi"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${idPrefix}-city`}
              className="block font-semibold text-[#0F172A]"
            >
              Kota
            </label>
            <input
              id={`${idPrefix}-city`}
              required
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-lead`}
              className="block font-semibold text-[#0F172A]"
            >
              Estimasi Kirim (Hari)
            </label>
            <input
              id={`${idPrefix}-lead`}
              type="number"
              min={1}
              max={30}
              value={leadTimeDays}
              onChange={(e) => setLeadTimeDays(Number(e.target.value || 1))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-semibold text-[#0F172A] tabular-nums"
            />
          </div>
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-email`}
            className="block font-semibold text-[#0F172A]"
          >
            Email Tampilan PO Sintetis (@demo.kasstok.id)
          </label>
          <input
            id={`${idPrefix}-email`}
            required
            type="email"
            placeholder="order.mitra@demo.kasstok.id"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 font-mono text-sm text-[#0F172A]"
          />
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-terms`}
            className="block font-semibold text-[#0F172A]"
          >
            Syarat Pembayaran
          </label>
          <input
            id={`${idPrefix}-terms`}
            value={paymentTerms}
            onChange={(e) => setPaymentTerms(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : "Simpan Pemasok"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

interface AddCashModalProps {
  cashBalanceRp: number;
  minSafeCashReserveRp: number;
  onClose: () => void;
  onSubmit: (data: {
    type: "IN" | "OUT";
    category: string;
    amountRp: number;
    description: string;
    confirmReserveBreach?: boolean;
  }) => Promise<ModalSubmitResult>;
}

export function AddCashModal({
  cashBalanceRp,
  minSafeCashReserveRp,
  onClose,
  onSubmit,
}: AddCashModalProps) {
  const idPrefix = useId();
  const [type, setType] = useState<"IN" | "OUT">("IN");
  const [category, setCategory] = useState("Pencairan Marketplace");
  const [amountRp, setAmountRp] = useState(1500000);
  const [description, setDescription] = useState("");
  const [confirmReserveBreach, setConfirmReserveBreach] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const projectedBalanceRp =
    type === "IN" ? cashBalanceRp + amountRp : cashBalanceRp - amountRp;
  const exceedsBalance = type === "OUT" && amountRp > cashBalanceRp;
  const breachesReserve =
    type === "OUT" &&
    !exceedsBalance &&
    projectedBalanceRp < minSafeCashReserveRp;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (exceedsBalance) {
      setFormError(
        `Nominal kas keluar melebihi saldo aktif saat ini (Rp${cashBalanceRp.toLocaleString("id-ID")}).`
      );
      return;
    }
    if (breachesReserve && !confirmReserveBreach) {
      setFormError(
        "Centang konfirmasi peringatan cadangan kas terlebih dahulu sebelum menyimpan."
      );
      return;
    }
    setSaving(true);
    try {
      const res = await onSubmit({
        type,
        category,
        amountRp,
        description,
        confirmReserveBreach,
      });
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal mencatat transaksi kas.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Catat Transaksi Kas Toko" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#F4F7FB] p-1">
          <button
            type="button"
            onClick={() => {
              setType("IN");
              setFormError(null);
            }}
            className={`min-h-[38px] rounded-lg py-1.5 font-semibold ${
              type === "IN"
                ? "bg-white text-[#1D4ED8] shadow-xs"
                : "text-[#475569]"
            }`}
          >
            Kas Masuk (+)
          </button>
          <button
            type="button"
            onClick={() => {
              setType("OUT");
              setFormError(null);
            }}
            className={`min-h-[38px] rounded-lg py-1.5 font-semibold ${
              type === "OUT"
                ? "bg-white text-[#B91C1C] shadow-xs"
                : "text-[#475569]"
            }`}
          >
            Kas Keluar (-)
          </button>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-amt`}
            className="block font-semibold text-[#0F172A]"
          >
            Nominal (Rp)
          </label>
          <input
            id={`${idPrefix}-amt`}
            type="number"
            step={50000}
            min={1000}
            value={amountRp}
            onChange={(e) => setAmountRp(Number(e.target.value || 0))}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-bold text-[#0F172A] tabular-nums"
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-cat`}
            className="block font-semibold text-[#0F172A]"
          >
            Kategori
          </label>
          <input
            id={`${idPrefix}-cat`}
            required
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-desc`}
            className="block font-semibold text-[#0F172A]"
          >
            Keterangan
          </label>
          <input
            id={`${idPrefix}-desc`}
            placeholder="Misal: Settlement Shopee minggu ini / biaya sewa gudang"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>

        {exceedsBalance && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#B91C1C]"
          >
            Nominal kas keluar melebihi saldo aktif saat ini (Rp
            {cashBalanceRp.toLocaleString("id-ID")}).
          </div>
        )}

        {breachesReserve && (
          <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-[#92400E]">
            <input
              type="checkbox"
              checked={confirmReserveBreach}
              onChange={(e) => setConfirmReserveBreach(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#92400E]"
            />
            <span>
              <strong>Peringatan cadangan kas:</strong> Transaksi ini akan
              menurunkan saldo menjadi Rp
              {projectedBalanceRp.toLocaleString("id-ID")} (di bawah cadangan
              minimum Rp{minSafeCashReserveRp.toLocaleString("id-ID")}). Saya
              menyetujui pencatatan pengeluaran manual ini.
            </span>
          </label>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={
              saving ||
              exceedsBalance ||
              (breachesReserve && !confirmReserveBreach)
            }
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : "Simpan Transaksi Kas"}
          </button>
        </div>
      </form>
    </ModalShell>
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
  }) => Promise<ModalSubmitResult>;
}

export function QuickSaleModal({
  products,
  onClose,
  onSubmit,
}: QuickSaleModalProps) {
  const idPrefix = useId();
  const availableProducts = products.filter((p) => p.currentStock > 0);
  const [productId, setProductId] = useState(availableProducts[0]?.id || "");
  const [quantity, setQuantity] = useState(1);
  const [channel, setChannel] = useState("Shopee Mall UMKM");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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
    setFormError(null);
    if (!selected || quantity < 1) {
      setFormError("Pilih produk dengan stok tersedia dan jumlah minimal 1.");
      return;
    }
    setSaving(true);
    try {
      const res = await onSubmit({
        productId: selected.id,
        mode: "RECORD_SALE",
        quantity,
        channel,
      });
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal mencatat penjualan.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Catat Penjualan / Pesanan Pembeli"
      subtitle="Otomatis potong stok, tambah Kas Masuk, dan rekam pesanan sintetis."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div>
          <label
            htmlFor={`${idPrefix}-prod`}
            className="block font-semibold text-[#0F172A]"
          >
            Pilih Produk yang Dibeli
          </label>
          <select
            id={`${idPrefix}-prod`}
            value={productId}
            onChange={(e) => {
              setProductId(e.target.value);
              setQuantity(1);
              setFormError(null);
            }}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-sm text-[#0F172A]"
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
            <label
              htmlFor={`${idPrefix}-qty`}
              className="block font-semibold text-[#0F172A]"
            >
              Jumlah Beli ({selected?.unit || "pcs"})
            </label>
            <input
              id={`${idPrefix}-qty`}
              type="number"
              min={1}
              max={selected?.currentStock || 1}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value || 1))}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-bold text-[#0F172A] tabular-nums"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-ch`}
              className="block font-semibold text-[#0F172A]"
            >
              Kanal Penjualan
            </label>
            <select
              id={`${idPrefix}-ch`}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              <option>Shopee Mall UMKM</option>
              <option>Tokopedia</option>
              <option>TikTok Shop</option>
              <option>WhatsApp / Kasir Toko</option>
            </select>
          </div>
        </div>

        {selected && (
          <div className="rounded-xl border border-blue-200 bg-[#EFF6FF] p-3 tabular-nums">
            <div className="flex items-center justify-between text-xs text-[#475569]">
              <span>Harga Satuan ({selected.sku})</span>
              <span className="font-semibold text-[#0F172A]">
                Rp{effectiveUnitPrice.toLocaleString("id-ID")}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between text-sm font-bold text-[#1D4ED8]">
              <span>Total Masuk ke Buku Kas</span>
              <span>+Rp{estTotalRp.toLocaleString("id-ID")}</span>
            </div>
            <div className="mt-1.5 border-t border-blue-200/70 pt-1.5 text-xs text-[#475569]">
              Sisa stok setelah terjual:{" "}
              <strong
                className={willDropLow ? "text-[#B91C1C]" : "text-[#0F172A]"}
              >
                {projectedStock} {selected.unit}
              </strong>{" "}
              (min ROP {selected.reorderPoint})
              {willDropLow && (
                <span className="ml-1 font-semibold text-[#B91C1C]">
                  - Menurun ke stok menipis.
                </span>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || !selected}
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Mencatat..." : "Simpan Penjualan"}
          </button>
        </div>
      </form>
    </ModalShell>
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
  }) => Promise<ModalSubmitResult>;
}

export function EditSupplierModal({
  supplier,
  onClose,
  onSubmit,
}: EditSupplierModalProps) {
  const idPrefix = useId();
  const [name, setName] = useState(supplier.name);
  const [city, setCity] = useState(supplier.city);
  const [email, setEmail] = useState(supplier.email);
  const [leadTimeDays, setLeadTimeDays] = useState(supplier.leadTimeDays);
  const [paymentTerms, setPaymentTerms] = useState(supplier.paymentTerms);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !email.trim()) {
      setFormError("Nama pemasok dan email sintetis wajib diisi.");
      return;
    }
    setSaving(true);
    try {
      const res = await onSubmit({
        supplierId: supplier.id,
        name,
        city,
        email,
        leadTimeDays,
        paymentTerms,
      });
      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error || "Gagal memperbarui data pemasok.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Edit Data Mitra Pemasok B2B"
      subtitle={<span className="font-mono">{supplier.id}</span>}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <ModalInlineError message={formError} />

        <div>
          <label
            htmlFor={`${idPrefix}-name`}
            className="block font-semibold text-[#0F172A]"
          >
            Nama Perusahaan / Pemasok
          </label>
          <input
            id={`${idPrefix}-name`}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${idPrefix}-city`}
              className="block font-semibold text-[#0F172A]"
            >
              Kota
            </label>
            <input
              id={`${idPrefix}-city`}
              required
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-lead`}
              className="block font-semibold text-[#0F172A]"
            >
              Estimasi Kirim (Hari)
            </label>
            <input
              id={`${idPrefix}-lead`}
              type="number"
              min={1}
              max={30}
              value={leadTimeDays}
              onChange={(e) => setLeadTimeDays(Number(e.target.value || 1))}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm font-semibold text-[#0F172A] tabular-nums"
            />
          </div>
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-email`}
            className="block font-semibold text-[#0F172A]"
          >
            Email Tampilan PO Sintetis (@demo.kasstok.id)
          </label>
          <input
            id={`${idPrefix}-email`}
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 font-mono text-sm text-[#0F172A]"
          />
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-terms`}
            className="block font-semibold text-[#0F172A]"
          >
            Syarat Pembayaran
          </label>
          <input
            id={`${idPrefix}-terms`}
            value={paymentTerms}
            onChange={(e) => setPaymentTerms(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-2 text-sm text-[#0F172A]"
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#D7E0EB] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : "Simpan Perubahan"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
