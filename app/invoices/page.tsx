"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Upload, Trash2, ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import { formatCurrency, formatDate } from "@/lib/utils";
import InvoiceReviewModal from "@/components/InvoiceReviewModal";

interface Invoice {
  id: string;
  supplier_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  amount: number | null;
  currency: string;
  status: "pending_review" | "confirmed" | "processed";
  created_at: string;
}

interface AnalyzeResult {
  extracted: {
    supplier_name: string | null;
    invoice_number: string | null;
    invoice_date: string | null;
    total_amount: number | null;
    currency: string;
    description: string | null;
  };
  matched_supplier: { id: string; name: string; score: number } | null;
}

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  pending_review: { label: "Pending Review", className: "bg-amber-100 text-amber-700" },
  confirmed: { label: "Confirmed", className: "bg-blue-100 text-blue-700" },
  processed: { label: "Processed", className: "bg-green-100 text-green-700" },
};

type SortKey = "created_at" | "invoice_date" | "supplier_name" | "invoice_number" | "amount" | "status";
type SortDir = "asc" | "desc";

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "created_at", label: "Date added" },
  { key: "invoice_date", label: "Invoice date" },
  { key: "supplier_name", label: "Supplier" },
  { key: "invoice_number", label: "Invoice #" },
  { key: "amount", label: "Amount" },
  { key: "status", label: "Status" },
];

const STATUS_ORDER: Record<Invoice["status"], number> = {
  pending_review: 0,
  confirmed: 1,
  processed: 2,
};

const SORT_STORAGE_KEY = "invoices-sort";

function sortValue(inv: Invoice, key: SortKey): string | number | null {
  switch (key) {
    case "amount":
      return inv.amount == null ? null : Number(inv.amount);
    case "status":
      return STATUS_ORDER[inv.status] ?? 0;
    case "created_at":
    case "invoice_date": {
      const v = inv[key];
      if (!v) return null;
      const t = new Date(v).getTime();
      return Number.isNaN(t) ? null : t;
    }
    default:
      return inv[key] || null;
  }
}

function compareInvoices(a: Invoice, b: Invoice, key: SortKey, dir: SortDir): number {
  const va = sortValue(a, key);
  const vb = sortValue(b, key);
  // Missing values always go last, regardless of direction
  if (va == null && vb == null) return 0;
  if (va == null) return 1;
  if (vb == null) return -1;
  const cmp =
    typeof va === "number" && typeof vb === "number"
      ? va - vb
      : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: "base" });
  return dir === "asc" ? cmp : -cmp;
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reviewData, setReviewData] = useState<AnalyzeResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | undefined>();
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    const res = await fetch("/api/invoices");
    setInvoices(await res.json());
  }

  // Restore the last-used sort order (saved in this browser only)
  function restoreSort() {
    try {
      const saved = JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) ?? "null");
      if (saved && SORT_OPTIONS.some((o) => o.key === saved.key)) {
        setSortKey(saved.key);
        setSortDir(saved.dir === "asc" ? "asc" : "desc");
      }
    } catch {}
  }

  useEffect(() => { load().finally(restoreSort); }, []);

  function applySort(key: SortKey, dir: SortDir) {
    setSortKey(key);
    setSortDir(dir);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify({ key, dir }));
    } catch {}
  }

  function onHeaderClick(key: SortKey) {
    if (key === sortKey) applySort(key, sortDir === "asc" ? "desc" : "asc");
    else applySort(key, key === "created_at" || key === "invoice_date" || key === "amount" ? "desc" : "asc");
  }

  const sortedInvoices = useMemo(
    () => [...invoices].sort((a, b) => compareInvoices(a, b, sortKey, sortDir)),
    [invoices, sortKey, sortDir]
  );

  function sortHeader(k: SortKey, label: string) {
    const active = sortKey === k;
    const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th key={k} className="text-left px-4 py-3 font-medium text-slate-600" aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          onClick={() => onHeaderClick(k)}
          className={`inline-flex items-center gap-1 hover:text-slate-900 ${active ? "text-slate-900" : ""}`}
        >
          {label}
          <Icon size={13} className={active ? "text-blue-600" : "text-slate-300"} />
        </button>
      </th>
    );
  }

  function releasePreview() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(undefined);
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploading(true);

    const localUrl = file.type.startsWith("image/")
      ? URL.createObjectURL(file)
      : undefined;

    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/invoices/analyze", { method: "POST", body: fd });
      const data: AnalyzeResult = await res.json();
      setPreviewUrl(localUrl);
      setReviewData(data);
    } catch {
      if (localUrl) URL.revokeObjectURL(localUrl);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function deleteInvoice(id: string) {
    if (!confirm("Delete this invoice?")) return;
    await fetch(`/api/invoices/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">Invoices</h1>
        <label className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 cursor-pointer">
          <Upload size={16} />
          {uploading ? "Analyzing…" : "Upload Invoice"}
          <input
            ref={fileRef}
            type="file"
            accept="image/*,.pdf"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
        </label>
      </div>

      {/* Drop zone */}
      <div
        className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
          dragging ? "border-blue-500 bg-blue-50" : "border-slate-300 bg-white"
        }`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
      >
        {uploading ? (
          <p className="text-blue-600 font-medium">Analyzing invoice with Claude Vision…</p>
        ) : (
          <>
            <Upload className="mx-auto text-slate-400 mb-3" size={32} />
            <p className="text-slate-500 text-sm">Drag & drop an invoice image here, or use the button above</p>
            <p className="text-slate-400 text-xs mt-1">Supports JPG, PNG, PDF</p>
          </>
        )}
      </div>

      {/* Sort controls */}
      <div className="flex items-center justify-end gap-2 text-sm">
        <label htmlFor="invoice-sort" className="text-slate-500">Sort by</label>
        <select
          id="invoice-sort"
          value={sortKey}
          onChange={(e) => applySort(e.target.value as SortKey, sortDir)}
          className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.key} value={o.key}>{o.label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => applySort(sortKey, sortDir === "asc" ? "desc" : "asc")}
          className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-700 hover:bg-slate-50"
          title={sortDir === "asc" ? "Ascending" : "Descending"}
        >
          {sortDir === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
          {sortDir === "asc" ? "Asc" : "Desc"}
        </button>
      </div>

      {/* Invoice table */}
      <div className="card p-0 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {sortHeader("supplier_name", "Supplier")}
              {sortHeader("invoice_number", "Invoice #")}
              {sortHeader("invoice_date", "Invoice Date")}
              {sortHeader("amount", "Amount")}
              {sortHeader("status", "Status")}
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {invoices.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No invoices yet.
                </td>
              </tr>
            ) : sortedInvoices.map((inv) => {
              const badge = STATUS_LABELS[inv.status] ?? STATUS_LABELS.pending_review;
              return (
                <tr key={inv.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-800">
                    {inv.supplier_name ?? <span className="text-amber-600 italic">Unknown</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{inv.invoice_number ?? "—"}</td>
                  <td className="px-4 py-3 text-slate-500">
                    {inv.invoice_date ? formatDate(inv.invoice_date) : "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {inv.amount ? formatCurrency(Number(inv.amount), inv.currency) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${badge.className}`}>
                      {badge.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 flex gap-2 justify-end">
                    <button
                      onClick={() => deleteInvoice(inv.id)}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {reviewData && (
        <InvoiceReviewModal
          data={reviewData}
          previewUrl={previewUrl}
          onClose={() => { releasePreview(); setReviewData(null); }}
          onSaved={() => { releasePreview(); setReviewData(null); load(); }}
        />
      )}
    </div>
  );
}
