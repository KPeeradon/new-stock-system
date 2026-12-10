// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PosPage from "../src/app/pos/page";
import { formatBaht } from "../src/lib/money";

// UI tests with a mocked fetch: no database, no server.

const water = { id: 1, sku: "SKU-1", name: "น้ำดื่ม", barcode: "111", priceSatang: 700, onHand: 5 };
const snack = { id: 2, sku: "SKU-2", name: "ขนม", barcode: "222", priceSatang: 1500, onHand: 0 };
const all = [water, snack];

type Reply = { status: number; body: unknown };
type Handler = (url: URL, init?: RequestInit) => Reply | undefined;

function mockApi(extra: Handler = () => undefined) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    let reply = extra(url, init);
    if (!reply && url.pathname === "/api/products") {
      const barcode = url.searchParams.get("barcode");
      const q = url.searchParams.get("q");
      const items = all.filter((p) =>
        barcode ? p.barcode === barcode : q ? p.name.includes(q) || p.sku.includes(q) : true,
      );
      reply = { status: 200, body: { items, total: items.length } };
    }
    if (!reply) throw new Error(`unmocked request: ${init?.method ?? "GET"} ${url.pathname}`);
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const checkoutOk: Handler = (url) =>
  url.pathname === "/api/checkout"
    ? { status: 201, body: { sale: { id: 9, receiptNo: "R-TEST-9", totalSatang: 1400 } } }
    : undefined;

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);
const postCalls = (fn: ReturnType<typeof mockApi>, path: string) =>
  fn.mock.calls.filter((c) => String(c[0]) === path);

async function setup(extra?: Handler) {
  const fetchMock = mockApi(extra);
  const user = userEvent.setup();
  render(<PosPage />);
  await screen.findByRole("button", { name: /น้ำดื่ม/ }); // wait for the first search
  return { fetchMock, user };
}

const total = () => screen.getByTestId("total").textContent;

beforeEach(() => {
  vi.stubGlobal("confirm", vi.fn(() => true));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("POS page", () => {
  it("lists products and disables out-of-stock ones", async () => {
    await setup();
    expect((screen.getByRole("button", { name: /ขนม/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /น้ำดื่ม/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("adds to the cart, changes quantity (capped at stock) and removes lines", async () => {
    const { user } = await setup();
    const product = screen.getByRole("button", { name: /น้ำดื่ม/ });

    await user.click(product);
    expect(total()).toBe(formatBaht(700));

    await user.click(screen.getByRole("button", { name: "เพิ่ม น้ำดื่ม" }));
    expect(total()).toBe(formatBaht(1400));

    for (let i = 0; i < 10; i++) await user.click(screen.getByRole("button", { name: "เพิ่ม น้ำดื่ม" }));
    expect(screen.getByLabelText("จำนวน น้ำดื่ม").textContent).toBe("5"); // capped at onHand

    await user.click(screen.getByRole("button", { name: "ลบ น้ำดื่ม" }));
    expect(total()).toBe(formatBaht(0));
    expect(screen.getByText("ยังไม่มีสินค้า")).toBeTruthy();
  });

  it("adds a product by barcode + Enter and clears the input", async () => {
    const { user, fetchMock } = await setup();
    const input = screen.getByLabelText("ค้นหาสินค้า") as HTMLInputElement;

    await user.type(input, "111{Enter}");

    await waitFor(() => expect(total()).toBe(formatBaht(700)));
    expect(input.value).toBe("");
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("barcode=111"))).toBe(true);
  });

  it("shows an error for an unknown barcode", async () => {
    const { user } = await setup();
    await user.type(screen.getByLabelText("ค้นหาสินค้า"), "999{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("999");
  });

  it("checks out with discount and payment method, then shows the receipt and clears the cart", async () => {
    const { user, fetchMock } = await setup(checkoutOk);
    await user.click(screen.getByRole("button", { name: /น้ำดื่ม/ }));
    await user.click(screen.getByRole("button", { name: "เพิ่ม น้ำดื่ม" })); // 2 x 7.00 = 14.00
    await user.type(screen.getByLabelText("ส่วนลด (บาท)"), "2");
    await user.selectOptions(screen.getByLabelText("ชำระด้วย"), "transfer");
    expect(total()).toBe(formatBaht(1200));

    await user.click(screen.getByRole("button", { name: "ชำระเงิน" }));

    const receipt = await screen.findByTestId("receipt");
    expect(receipt.textContent).toContain("R-TEST-9");
    expect(bodyOf(postCalls(fetchMock, "/api/checkout")[0])).toEqual({
      items: [{ productId: 1, qty: 2 }],
      paymentMethod: "transfer",
      discountSatang: 200,
    });
    expect(screen.getByText("ยังไม่มีสินค้า")).toBeTruthy();
  });

  it("blocks checkout when the discount is invalid or larger than the subtotal", async () => {
    const { user } = await setup(checkoutOk);
    await user.click(screen.getByRole("button", { name: /น้ำดื่ม/ }));
    const pay = screen.getByRole("button", { name: "ชำระเงิน" }) as HTMLButtonElement;
    const discount = screen.getByLabelText("ส่วนลด (บาท)");

    await user.type(discount, "50");
    expect(pay.disabled).toBe(true);
    await user.clear(discount);
    await user.type(discount, "abc");
    expect(pay.disabled).toBe(true);
    await user.clear(discount);
    await user.type(discount, "1.5");
    expect(pay.disabled).toBe(false);
  });

  it("explains which product is short when the server answers 409", async () => {
    const { user } = await setup((url) =>
      url.pathname === "/api/checkout"
        ? {
            status: 409,
            body: {
              error: {
                code: "INSUFFICIENT_STOCK",
                message: "Insufficient stock",
                details: [{ productId: 1, requested: 1, available: 0 }],
              },
            },
          }
        : undefined,
    );
    await user.click(screen.getByRole("button", { name: /น้ำดื่ม/ }));
    await user.click(screen.getByRole("button", { name: "ชำระเงิน" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("น้ำดื่ม");
    expect(alert.textContent).toContain("เหลือ 0");
    expect(screen.queryByTestId("receipt")).toBeNull();
    expect(screen.getByLabelText("จำนวน น้ำดื่ม").textContent).toBe("1"); // cart kept for retry
  });

  it("voids the last receipt after confirmation", async () => {
    const { user, fetchMock } = await setup((url, init) => {
      if (url.pathname === "/api/checkout")
        return { status: 201, body: { sale: { id: 9, receiptNo: "R-TEST-9", totalSatang: 700 } } };
      if (url.pathname === "/api/sales/9/void" && init?.method === "POST")
        return { status: 200, body: { sale: { id: 9, status: "void" } } };
    });
    await user.click(screen.getByRole("button", { name: /น้ำดื่ม/ }));
    await user.click(screen.getByRole("button", { name: "ชำระเงิน" }));
    await screen.findByTestId("receipt");

    await user.click(screen.getByRole("button", { name: /ยกเลิกบิล/ }));

    await waitFor(() => expect(screen.getByTestId("receipt").textContent).toContain("ยกเลิกบิลแล้ว"));
    expect(postCalls(fetchMock, "/api/sales/9/void")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /ยกเลิกบิล \(void\)/ })).toBeNull();
  });

  it("does not void when the confirmation is declined", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false));
    const { user, fetchMock } = await setup(checkoutOk);
    await user.click(screen.getByRole("button", { name: /น้ำดื่ม/ }));
    await user.click(screen.getByRole("button", { name: "ชำระเงิน" }));
    await screen.findByTestId("receipt");

    await user.click(screen.getByRole("button", { name: /ยกเลิกบิล/ }));

    expect(postCalls(fetchMock, "/api/sales/9/void")).toHaveLength(0);
    expect(screen.getByTestId("receipt").textContent).toContain("บันทึกบิลแล้ว");
  });
});
