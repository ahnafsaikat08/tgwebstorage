import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TG Cloud Storage — Telegram Private Channel + MongoDB",
  description:
    "Test cloud file storage dashboard backed by a Telegram Private Channel and MongoDB.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#090d16] text-slate-100 antialiased selection:bg-sky-500/30">
        {children}
      </body>
    </html>
  );
}
