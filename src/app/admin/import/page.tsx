"use client";

import { useState } from "react";
import { ApiError, api, friendlyError } from "../../../lib/api";

type RowResult = {
  line: number;
  sku: string;
  name: string;
  status: "create" | "skip" | "error";
  message?: string;
};
type Report = {
  rows: RowResult[];
  summary: { create: number; skip: number; error: number };
  newCategories: string[];
  unknownColumns: string[];
  imported: boolean;
};

const TEMPLATE =
  "sku,name,barcode,category,unit,cost,price,reorder_point,stock\n" +
  "SKU-1001,น้ำดื่ม 600ml,8851234567890,เครื่องดื่ม,ขวด,4.50,7,10,24\n";
const TEMPLATE_HREF = "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + TEMPLATE);

const STATUS_LABEL = { create: "สร้างใหม่", skip: "ข้าม", error: "ผิดพลาด" } as const;
const MAX_SHOWN = 200;

function readText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export default function ImportPage() {
  const [fileName, setFileName] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(text: string, dryRun: boolean) {
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ report: Report }>("/api/products/import", {
        method: "POST",
        body: JSON.stringify({ csv: text, dryRun }),
      });
      setReport(data.report);
      return data.report;
    } catch (e) {
      if (e instanceof ApiError && e.code === "IMPORT_HAS_ERRORS") setReport(e.details as Report);
      else setReport(null);
      setError(friendlyError(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // lets the user pick the same file again after fixing it
    if (!file) return;
    setFileName(file.name);
    setDone(null);
    setReport(null);
    try {
      const text = await readText(file);
      setCsv(text);
      await send(text, true); // preview only: nothing is written yet
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  async function runImport() {
    if (!csv) return;
    const result = await send(csv, false);
    if (result?.imported) {
      setDone(`นำเข้าสำเร็จ ${result.summary.create} รายการ`);
      setCsv(null);
    }
  }

  const canImport = !!report && report.summary.error === 0 && report.summary.create > 0 && !busy && !done;
  const rows = report ? [...report.rows].sort((a, b) => Number(b.status === "error") - Number(a.status === "error")) : [];

  return (
    <div className="grid gap-4">
      <h1 className="text-xl font-semibold">นำเข้าสินค้าจาก CSV</h1>

      <div className="rounded border p-4 text-sm">
        <p>
          คอลัมน์ที่ใช้: <code>sku</code>* <code>name</code>* <code>barcode</code> <code>category</code> <code>unit</code>{" "}
          <code>cost</code> <code>price</code> (บาท) <code>reorder_point</code> <code>stock</code> (จำนวนตั้งต้น)
        </p>
        <ul className="mt-2 list-disc pl-5 opacity-80">
          <li>บันทึกจาก Excel เป็น “CSV UTF-8” เพื่อให้ภาษาไทยไม่เพี้ยน</li>
          <li>SKU ที่มีอยู่แล้วจะถูกข้าม (ไม่แก้ไขข้อมูลเดิม) และ stock นับเฉพาะสินค้าที่สร้างใหม่</li>
          <li>ถ้ามีแถวผิดพลาดแม้แถวเดียว จะไม่นำเข้าอะไรเลย ให้แก้ไฟล์แล้วเลือกใหม่</li>
        </ul>
        <a href={TEMPLATE_HREF} download="products-template.csv" className="mt-2 inline-block underline">
          ดาวน์โหลดไฟล์ตัวอย่าง
        </a>
      </div>

      <label className="grid gap-1">
        เลือกไฟล์ CSV
        <input type="file" accept=".csv,text/csv" onChange={onFile} className="rounded border p-2" />
      </label>
      {fileName && <p className="text-sm opacity-70">ไฟล์: {fileName}</p>}

      {error && (
        <p role="alert" className="rounded border border-red-400 px-3 py-2 text-red-600">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="rounded border border-green-500 px-3 py-2">
          {done}
        </p>
      )}

      {report && (
        <section className="grid gap-2" aria-label="ผลตรวจไฟล์">
          <p data-testid="summary" className="font-medium">
            {report.imported ? "นำเข้าแล้ว: " : "ตรวจไฟล์แล้ว: "}
            สร้างใหม่ {report.summary.create} · ข้าม {report.summary.skip} · ผิดพลาด {report.summary.error}
          </p>
          {report.newCategories.length > 0 && <p className="text-sm">หมวดใหม่ที่จะสร้าง: {report.newCategories.join(", ")}</p>}
          {report.unknownColumns.length > 0 && (
            <p className="text-sm opacity-70">คอลัมน์ที่ไม่รู้จัก (ถูกละเว้น): {report.unknownColumns.join(", ")}</p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  <th className="p-1">บรรทัด</th>
                  <th className="p-1">SKU</th>
                  <th className="p-1">ชื่อ</th>
                  <th className="p-1">สถานะ</th>
                  <th className="p-1">รายละเอียด</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, MAX_SHOWN).map((r) => (
                  <tr key={r.line} className={`border-b ${r.status === "error" ? "text-red-600" : ""}`}>
                    <td className="p-1">{r.line}</td>
                    <td className="p-1">{r.sku}</td>
                    <td className="p-1">{r.name}</td>
                    <td className="p-1">{STATUS_LABEL[r.status]}</td>
                    <td className="p-1">{r.message ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > MAX_SHOWN && <p className="p-1 text-sm opacity-70">แสดง {MAX_SHOWN} จาก {rows.length} แถว (แถวที่ผิดพลาดมาก่อน)</p>}
          </div>
          <button
            type="button"
            onClick={runImport}
            disabled={!canImport}
            className="w-fit rounded border px-4 py-2 font-semibold disabled:opacity-40"
          >
            {busy ? "กำลังทำงาน..." : `นำเข้า ${report.summary.create} รายการ`}
          </button>
        </section>
      )}
    </div>
  );
}
