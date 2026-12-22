import type { Metadata, Viewport } from "next";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AI Builder Africa", template: "%s - AI Builder Africa" },
  description: "Describe a website or an application in your own words and get working software you can edit, test and publish.",
};
export const viewport: Viewport = { themeColor: "#10231a" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="min-h-dvh font-sans antialiased">{children}<Toaster position="top-center" /></body></html>;
}
