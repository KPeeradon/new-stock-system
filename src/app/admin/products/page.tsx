"use client";

import { useEffect, useRef, useState } from "react";
import { api, friendlyError } from "../../../lib/api";
import { formatBaht } from "../../../lib/money";
import type { Category, ProductRow } from "../../../lib/types";
import ProductForm from "./ProductForm";
import ReceiveForm from "./ReceiveForm";

const PAGE_SIZE = 20;

type Panel =
  | { kind: "create" }
  | { kind: "edit"; product: ProductRow }
  | { kind: "receive"; product: ProductRow }
  | null;

export default function AdminProductsPage() {
  const [items, setItems] = useState<ProductRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState("");
  const [lowStock, setLowStock] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(async () => {
      const id = ++latest.current;
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (q.trim()) params.set("q", q.trim());
      if (lowStock) params.set("lowStock", "true");
      if (includeInactive) params.set("includeInactive", "true");
      try {
        const data = await api<{ items: ProductRow[]; total: number }>(`/api/products?${params}`);
        if (id !== latest.current) return; // a newer request is in flight
        setItems(data.items);
        setTotal(data.total);
      } catch (e) {
        if (id === latest.current) setNotice({ kind: "error", text: friendlyError(e) });
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, lowStock, includeInactive, offset, reloadKey]);

  useEffect(() => {
    api<{ categories: Category[] }>("/api/categories")
      .then((d) => setCategories(d.categories))
      .catch((e) => setNotice({ kind: "error", text: friendlyError(e) }));
  }, []);

  const categoryName = (id: number | null) => categories.find((c) => c.id === id)?.name ?? "-";
  const reload = () => setReloadKey((k) => k + 1);

  function saved(message: string) {
    setPanel(null);
    setNotice({ kind: "ok", text: message });
    reload();
  }

  async function toggleActive(p: ProductRow) {
    try {
      await api(`/api/products/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !p.isActive }),
      });
      setNotice({ kind: "ok", text: `${p.isActive ? "ปิด" : "เปิด"}ใช้งาน ${p.name} แล้ว` });
      reload();
    } catch (e) {
      setNotice({ kind: "error", text: friendlyError(e) });
    }
  }

  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE_SIZE, total);
  const btn = "rounded border px-2 py-1";

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">สินค้า</h1>
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            setPanel({ kind: "create" });
          }}
          className="ml-auto rounded border px-3 py-1 font-semibold"
        >
          เพิ่มสินค้า
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          aria-label="ค้นหาสินค้า"
          placeholder="ค้นหาชื่อ / SKU"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
          className="rounded border px-3 py-1"
        />
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={lowStock}
            onChange={(e) => {
              setLowStock(e.target.checked);
              setOffset(0);
            }}
          />
          เฉพาะใกล้หมด
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => {
              setIncludeInactive(e.target.checked);
              setOffset(0);
            }}
          />
          รวมที่ปิดใช้งาน
        </label>
      </div>

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded border px-3 py-2 ${notice.kind === "error" ? "border-red-400 text-red-600" : "border-green-500"}`}
        >
          {notice.text}
        </p>
      )}

      {panel?.kind === "create" && (
        <ProductForm
          mode="create"
          categories={categories}
          onCategoryCreated={(c) => setCategories((prev) => [...prev, c])}
          onSaved={saved}
          onCancel={() => setPanel(null)}
        />
      )}
      {panel?.kind === "edit" && (
        <ProductForm
          key={panel.product.id}
          mode="edit"
          product={panel.product}
          categories={categories}
          onCategoryCreated={(c) => setCategories((prev) => [...prev, c])}
          onSaved={saved}
          onCancel={() => setPanel(null)}
        />
      )}
      {panel?.kind === "receive" && (
        <ReceiveForm key={panel.product.id} product={panel.product} onSaved={saved} onCancel={() => setPanel(null)} />
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b">
              <th className="p-2">SKU</th>
              <th className="p-2">ชื่อ</th>
              <th className="p-2">หมวด</th>
              <th className="p-2 text-right">ต้นทุน</th>
              <th className="p-2 text-right">ราคา</th>
              <th className="p-2 text-right">คงเหลือ</th>
              <th className="p-2">สถานะ</th>
              <th className="p-2">จัดการ</th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => {
              const low = p.isActive && p.onHand <= p.reorderPoint;
              return (
                <tr key={p.id} className={`border-b ${p.isActive ? "" : "opacity-50"}`}>
                  <td className="p-2">{p.sku}</td>
                  <td className="p-2">{p.name}</td>
                  <td className="p-2">{categoryName(p.categoryId)}</td>
                  <td className="p-2 text-right">{formatBaht(p.costSatang)}</td>
                  <td className="p-2 text-right">{formatBaht(p.priceSatang)}</td>
                  <td className="p-2 text-right">
                    {p.onHand} {p.unit}
                  </td>
                  <td className="p-2">
                    {!p.isActive ? "ปิดใช้งาน" : low ? <strong className="text-red-600">ใกล้หมด</strong> : "ปกติ"}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      <button type="button" aria-label={`แก้ไข ${p.name}`} onClick={() => { setNotice(null); setPanel({ kind: "edit", product: p }); }} className={btn}>
                        แก้ไข
                      </button>
                      {p.isActive && (
                        <button type="button" aria-label={`รับของ ${p.name}`} onClick={() => { setNotice(null); setPanel({ kind: "receive", product: p }); }} className={btn}>
                          รับของ
                        </button>
                      )}
                      <button type="button" aria-label={`${p.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน"} ${p.name}`} onClick={() => toggleActive(p)} className={btn}>
                        {p.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {items.length === 0 && <p className="p-2 opacity-70">ไม่พบสินค้า</p>}
      </div>

      <div className="flex items-center gap-3">
        <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className={`${btn} disabled:opacity-40`}>
          ก่อนหน้า
        </button>
        <span>
          {from}-{to} จาก {total}
        </span>
        <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className={`${btn} disabled:opacity-40`}>
          ถัดไป
        </button>
      </div>
    </div>
  );
}
