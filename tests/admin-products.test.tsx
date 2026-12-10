// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminProductsPage from "../src/app/admin/products/page";
import { formatBaht } from "../src/lib/money";
import { bodyOf, callsTo, mockFetch, type Handler } from "./helpers/mock-fetch";

const categories = [
  { id: 1, name: "เครื่องดื่ม" },
  { id: 2, name: "ขนม" },
];
const water = { id: 1, sku: "SKU-1", name: "น้ำดื่ม", barcode: "111", categoryId: 1, unit: "ขวด", costSatang: 450, priceSatang: 700, reorderPoint: 10, isActive: true, onHand: 5 };
const snack = { id: 2, sku: "SKU-2", name: "ขนมปัง", barcode: null, categoryId: 2, unit: "ถุง", costSatang: 1000, priceSatang: 1500, reorderPoint: 5, isActive: true, onHand: 20 };

function listHandler(extra: Handler = () => undefined, total?: number): Handler {
  return (url, init) => {
    const custom = extra(url, init);
    if (custom) return custom;
    if (url.pathname === "/api/categories" && !init?.method) return { status: 200, body: { categories } };
    if (url.pathname === "/api/products" && !init?.method) {
      const q = url.searchParams.get("q");
      const low = url.searchParams.get("lowStock") === "true";
      const items = [water, snack].filter(
        (p) => (!q || p.name.includes(q) || p.sku.includes(q)) && (!low || p.onHand <= p.reorderPoint),
      );
      return { status: 200, body: { items, total: total ?? items.length, limit: 20, offset: 0 } };
    }
  };
}

async function setup(extra?: Handler, total?: number) {
  const fetchMock = mockFetch(listHandler(extra, total));
  const user = userEvent.setup();
  render(<AdminProductsPage />);
  await screen.findByText("น้ำดื่ม");
  return { fetchMock, user };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("admin products page", () => {
  it("lists products with category, prices and stock, and flags low stock", async () => {
    await setup();
    const row = screen.getByText("น้ำดื่ม").closest("tr")!;
    expect(within(row).getByText("เครื่องดื่ม")).toBeTruthy();
    expect(within(row).getByText(formatBaht(700))).toBeTruthy();
    expect(within(row).getByText(formatBaht(450))).toBeTruthy();
    expect(within(row).getByText("ใกล้หมด")).toBeTruthy(); // 5 <= 10
    const other = screen.getByText("ขนมปัง").closest("tr")!;
    expect(within(other).queryByText("ใกล้หมด")).toBeNull();
    expect(within(other).getByText("ปกติ")).toBeTruthy();
  });

  it("searches and filters low stock through the API", async () => {
    const { user, fetchMock } = await setup();

    await user.type(screen.getByLabelText("ค้นหาสินค้า"), "ขนม");
    await waitFor(() => expect(screen.queryByText("น้ำดื่ม")).toBeNull());
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("q=%E0%B8%82%E0%B8%99%E0%B8%A1"))).toBe(true);

    await user.clear(screen.getByLabelText("ค้นหาสินค้า"));
    await user.click(screen.getByLabelText("เฉพาะใกล้หมด"));
    await waitFor(() => expect(screen.queryByText("ขนมปัง")).toBeNull());
    expect(screen.getByText("น้ำดื่ม")).toBeTruthy();
  });

  it("paginates 20 at a time", async () => {
    const { user, fetchMock } = await setup(undefined, 45);
    expect(screen.getByText("1-20 จาก 45")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "ถัดไป" }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("offset=20"))).toBe(true));
  });

  it("creates a product: converts baht to satang and refreshes the list", async () => {
    const { user, fetchMock } = await setup((url, init) =>
      url.pathname === "/api/products" && init?.method === "POST"
        ? { status: 201, body: { product: { ...water, id: 3 } } }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: "เพิ่มสินค้า" }));
    const form = screen.getByRole("form", { name: "เพิ่มสินค้า" });

    await user.type(within(form).getByLabelText("SKU"), " SKU-9 ");
    await user.type(within(form).getByLabelText("ชื่อสินค้า"), "ชาเขียว");
    await user.type(within(form).getByLabelText("ต้นทุน (บาท)"), "4.5");
    await user.type(within(form).getByLabelText("ราคาขาย (บาท)"), "12");
    await user.selectOptions(within(form).getByLabelText("หมวดหมู่"), "2");
    await user.clear(within(form).getByLabelText("จุดสั่งซื้อ (reorder point)"));
    await user.type(within(form).getByLabelText("จุดสั่งซื้อ (reorder point)"), "6");
    const before = callsTo(fetchMock, "/api/products", undefined).length;
    await user.click(within(form).getByRole("button", { name: "บันทึก" }));

    await screen.findByText("เพิ่มสินค้า ชาเขียว แล้ว");
    expect(bodyOf(callsTo(fetchMock, "/api/products", "POST")[0])).toEqual({
      sku: "SKU-9",
      name: "ชาเขียว",
      unit: "pcs",
      costSatang: 450,
      priceSatang: 1200,
      reorderPoint: 6,
      categoryId: 2,
    });
    expect(screen.queryByRole("form", { name: "เพิ่มสินค้า" })).toBeNull(); // panel closed
    await waitFor(() => expect(callsTo(fetchMock, "/api/products").length).toBeGreaterThan(before + 1)); // reloaded
  });

  it("validates the form locally and shows server errors", async () => {
    const { user, fetchMock } = await setup((url, init) =>
      url.pathname === "/api/products" && init?.method === "POST"
        ? { status: 409, body: { error: { code: "SKU_TAKEN", message: "SKU already exists" } } }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: "เพิ่มสินค้า" }));
    const form = screen.getByRole("form", { name: "เพิ่มสินค้า" });

    await user.click(within(form).getByRole("button", { name: "บันทึก" }));
    expect((await within(form).findByRole("alert")).textContent).toContain("SKU");
    expect(callsTo(fetchMock, "/api/products", "POST")).toHaveLength(0);

    await user.type(within(form).getByLabelText("SKU"), "SKU-1");
    await user.type(within(form).getByLabelText("ชื่อสินค้า"), "ซ้ำ");
    await user.type(within(form).getByLabelText("ราคาขาย (บาท)"), "abc");
    await user.click(within(form).getByRole("button", { name: "บันทึก" }));
    expect((await within(form).findByRole("alert")).textContent).toContain("ตัวเลข");
    expect(callsTo(fetchMock, "/api/products", "POST")).toHaveLength(0);

    await user.clear(within(form).getByLabelText("ราคาขาย (บาท)"));
    await user.type(within(form).getByLabelText("ราคาขาย (บาท)"), "10");
    await user.click(within(form).getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(within(form).getByRole("alert").textContent).toBe("SKU นี้ถูกใช้แล้ว"));
  });

  it("edits a product with the form pre-filled, and can clear the barcode", async () => {
    const { user, fetchMock } = await setup((url, init) =>
      url.pathname === "/api/products/1" && init?.method === "PATCH"
        ? { status: 200, body: { product: water } }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: "แก้ไข น้ำดื่ม" }));
    const form = screen.getByRole("form", { name: "แก้ไขสินค้า" });
    expect((within(form).getByLabelText("ราคาขาย (บาท)") as HTMLInputElement).value).toBe("7.00");
    expect((within(form).getByLabelText("Barcode") as HTMLInputElement).value).toBe("111");

    await user.clear(within(form).getByLabelText("ราคาขาย (บาท)"));
    await user.type(within(form).getByLabelText("ราคาขาย (บาท)"), "8.5");
    await user.clear(within(form).getByLabelText("Barcode"));
    await user.click(within(form).getByRole("button", { name: "บันทึก" }));

    await screen.findByText("บันทึก น้ำดื่ม แล้ว");
    expect(bodyOf(callsTo(fetchMock, "/api/products/1", "PATCH")[0])).toMatchObject({
      priceSatang: 850,
      costSatang: 450,
      barcode: null,
      categoryId: 1,
    });
  });

  it("receives stock and reports the new quantity", async () => {
    const { user, fetchMock } = await setup((url, init) =>
      url.pathname === "/api/stock/receive" && init?.method === "POST"
        ? { status: 201, body: { movements: [], stock: [{ productId: 1, qtyOnHand: 17 }] } }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: "รับของ น้ำดื่ม" }));
    const form = screen.getByRole("form", { name: "รับของเข้า" });

    await user.click(within(form).getByRole("button", { name: "บันทึกการรับของ" }));
    expect((await within(form).findByRole("alert")).textContent).toContain("จำนวน"); // empty qty rejected locally
    expect(callsTo(fetchMock, "/api/stock/receive")).toHaveLength(0);

    await user.type(within(form).getByLabelText("จำนวนที่รับ"), "12");
    await user.type(within(form).getByLabelText("หมายเหตุ"), "ใบส่งของ 55");
    await user.click(within(form).getByRole("button", { name: "บันทึกการรับของ" }));

    expect((await screen.findByRole("status")).textContent).toBe("รับเข้า น้ำดื่ม +12 คงเหลือ 17");
    expect(bodyOf(callsTo(fetchMock, "/api/stock/receive")[0])).toEqual({
      items: [{ productId: 1, qty: 12 }],
      note: "ใบส่งของ 55",
    });
  });

  it("deactivates a product", async () => {
    const { user, fetchMock } = await setup((url, init) =>
      url.pathname === "/api/products/2" && init?.method === "PATCH"
        ? { status: 200, body: { product: { ...snack, isActive: false } } }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: "ปิดใช้งาน ขนมปัง" }));
    await screen.findByText("ปิดใช้งาน ขนมปัง แล้ว");
    expect(bodyOf(callsTo(fetchMock, "/api/products/2", "PATCH")[0])).toEqual({ isActive: false });
  });

  it("creates a category from inside the form and selects it", async () => {
    const { user, fetchMock } = await setup((url, init) =>
      url.pathname === "/api/categories" && init?.method === "POST"
        ? { status: 201, body: { category: { id: 9, name: "ของใช้" } } }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: "เพิ่มสินค้า" }));
    const form = screen.getByRole("form", { name: "เพิ่มสินค้า" });
    await user.type(within(form).getByLabelText("ชื่อหมวดใหม่"), "ของใช้");
    await user.click(within(form).getByRole("button", { name: "เพิ่มหมวด" }));

    await waitFor(() => expect((within(form).getByLabelText("หมวดหมู่") as HTMLSelectElement).value).toBe("9"));
    expect(bodyOf(callsTo(fetchMock, "/api/categories", "POST")[0])).toEqual({ name: "ของใช้" });
  });
});
