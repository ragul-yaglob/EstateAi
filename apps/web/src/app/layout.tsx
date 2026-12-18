import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "EstateAI Console — Real Estate AI Automation Platform",
  description:
    "Multi-tenant enterprise Real Estate AI Automation platform for CRM, WhatsApp, Email, Voice, and Workflow orchestration.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
