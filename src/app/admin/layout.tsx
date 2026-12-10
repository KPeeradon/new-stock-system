import Link from "next/link";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl p-4">
      <nav className="mb-4 flex gap-4 border-b pb-2">
        <Link href="/" className="underline">
          ← POS
        </Link>
        <Link href="/admin/products" className="underline">
          สินค้า
        </Link>
        <Link href="/admin/import" className="underline">
          นำเข้า CSV
        </Link>
      </nav>
      {children}
    </div>
  );
}
