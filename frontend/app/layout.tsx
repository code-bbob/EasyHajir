import type { Metadata } from "next";
import localFont from "next/font/local";
import { Suspense } from "react";
import "./globals.css";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FilterProvider } from "@/hooks/useFilters";
import { RightSidebarProvider } from "@/hooks/useRightSidebar";
import { AppShell } from '@/components/AppShell'

// Fonts are bundled rather than fetched with next/font/google: Google sometimes
// returns URLs that Turbopack cannot parse, which fails the build.
const plexSans = localFont({
  variable: "--font-plex-sans",
  src: [
    { path: "./fonts/ibm-plex-sans-400-600-normal.woff2", weight: "400 600", style: "normal" },
  ],
});

const plexMono = localFont({
  variable: "--font-plex-mono",
  src: [
    { path: "./fonts/ibm-plex-mono-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-mono-600-normal.woff2", weight: "600", style: "normal" },
  ],
});

const fraunces = localFont({
  variable: "--font-fraunces",
  src: [
    { path: "./fonts/fraunces-100-900-normal.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/fraunces-100-900-italic.woff2", weight: "100 900", style: "italic" },
  ],
  adjustFontFallback: "Times New Roman",
});

export const metadata: Metadata = {
  title: "EasyHajir - Attendance Management",
  description: "Employee attendance tracking and management system",
  icons: {
    icon: "/cropped.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plexSans.variable} ${plexMono.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col overflow-x-hidden">
        <FilterProvider>
          <RightSidebarProvider>
            <TooltipProvider>
              <Suspense fallback={null}>
                <AppShell>{children}</AppShell>
              </Suspense>
            </TooltipProvider>
          </RightSidebarProvider>
        </FilterProvider>
      </body>
    </html>
  );
}
