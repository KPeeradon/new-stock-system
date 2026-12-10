// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ImportPage from "../src/app/admin/import/page";
import { bodyOf, callsTo, mockFetch, type Handler } from "./helpers/mock-fetch";

const CSV = "sku,name,price\nS1,Water,7\nS2,Snack,15\n";
const file = (text = CSV) => new File([text], "products.csv", { type: "text/csv" });

const okReport = (imported = false) => ({
  rows: [
    { line: 2, sku: "S1", name: "Water", status: "create" },
    { line: 3, sku: "S2", name: "Snack", status: "skip", message: "SKU already exists (left unchanged)" },
  ],
  summary: { create: 1, skip: 1, error: 0 },
  newCategories: ["ของใช้"],
  unknownColumns: ["colour"],
  imported,
});

const errorReport = {
  rows: [
    { line: 2, sku: "S1", name: "Water", status: "create" },
    { line: 3, sku: "", name: "No sku", status: "error", message: "sku is required" },
  ],
  summary: { create: 1, skip: 0, error: 1 },
  newCategories: [],
  unknownColumns: [],
  imported: false,
};

function setup(handler: Handler) {
  const fetchMock = mockFetch(handler);
  const user = userEvent.setup();
  render(<ImportPage />);
  return { fetchMock, user };
}
const upload = (user: ReturnType<typeof userEvent.setup>, f = file()) =>
  user.upload(screen.getByLabelText("เลือกไฟล์ CSV"), f);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("admin import page", () => {
  it("previews with a dry run, then imports after confirmation", async () => {
    const { user, fetchMock } = setup((url, init) => {
      if (url.pathname !== "/api/products/import") return undefined;
      const dry = JSON.parse(init!.body as string).dryRun;
      return { status: 200, body: { report: okReport(!dry) } };
    });

    await upload(user);

    expect((await screen.findByTestId("summary")).textContent).toBe("ตรวจไฟล์แล้ว: สร้างใหม่ 1 · ข้าม 1 · ผิดพลาด 0");
    expect(bodyOf(callsTo(fetchMock, "/api/products/import")[0])).toEqual({ csv: CSV, dryRun: true });
    expect(screen.getByText(/หมวดใหม่ที่จะสร้าง: ของใช้/)).toBeTruthy();
    expect(screen.getByText(/colour/)).toBeTruthy();
    expect(screen.getByText("SKU already exists (left unchanged)")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "นำเข้า 1 รายการ" }));

    expect((await screen.findByRole("status")).textContent).toBe("นำเข้าสำเร็จ 1 รายการ");
    expect(callsTo(fetchMock, "/api/products/import")).toHaveLength(2);
    expect(bodyOf(callsTo(fetchMock, "/api/products/import")[1])).toEqual({ csv: CSV, dryRun: false });
    expect((screen.getByRole("button", { name: /นำเข้า/ }) as HTMLButtonElement).disabled).toBe(true); // no double import
  });

  it("blocks the import and lists the problems when the file has errors", async () => {
    const { user, fetchMock } = setup((url) =>
      url.pathname === "/api/products/import" ? { status: 200, body: { report: errorReport } } : undefined,
    );
    await upload(user);

    const summary = await screen.findByTestId("summary");
    expect(summary.textContent).toContain("ผิดพลาด 1");
    const errorRow = screen.getByText("sku is required").closest("tr")!;
    expect(within(errorRow).getByText("ผิดพลาด")).toBeTruthy();
    // error rows are shown first
    const firstDataRow = screen.getAllByRole("row")[1];
    expect(firstDataRow.textContent).toContain("sku is required");

    const importButton = screen.getByRole("button", { name: /นำเข้า/ }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(true);
    await userEvent.setup().click(importButton);
    expect(callsTo(fetchMock, "/api/products/import")).toHaveLength(1); // only the preview
  });

  it("shows the server's message for an unusable file", async () => {
    const { user } = setup((url) =>
      url.pathname === "/api/products/import"
        ? { status: 400, body: { error: { code: "CSV_MISSING_COLUMNS", message: "Missing required column(s): sku" } } }
        : undefined,
    );
    await upload(user, file("name,price\nWater,7"));
    expect((await screen.findByRole("alert")).textContent).toContain("Missing required column(s): sku");
    expect(screen.queryByTestId("summary")).toBeNull();
  });

  it("can pick the same file again after fixing it", async () => {
    let n = 0;
    const { user, fetchMock } = setup((url) =>
      url.pathname === "/api/products/import"
        ? { status: 200, body: { report: n++ === 0 ? errorReport : okReport() } }
        : undefined,
    );
    await upload(user);
    await screen.findByText("sku is required");
    // the input is cleared after reading, otherwise the browser will not fire
    // "change" when the user picks the same (now fixed) file again
    expect((screen.getByLabelText("เลือกไฟล์ CSV") as HTMLInputElement).files).toHaveLength(0);

    await upload(user, file("sku,name,price\nS1,Water,7\n"));
    await waitFor(() => expect(screen.queryByText("sku is required")).toBeNull());
    expect(callsTo(fetchMock, "/api/products/import")).toHaveLength(2);
    expect((screen.getByRole("button", { name: "นำเข้า 1 รายการ" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
