import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Stock POS",
  description: "Small-shop stock and point-of-sale system",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
