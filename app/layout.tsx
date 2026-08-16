import type { Metadata, Viewport } from "next";
import { Inter, Noto_Sans_KR } from "next/font/google";
import "./globals.css";

const notoSansKr = Noto_Sans_KR({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const inter = Inter({
  variable: "--font-amount",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "나의 Smart 가계부",
  description: "날짜, 금액, 내용으로 지출을 기록하는 간단한 가계부",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${notoSansKr.variable} ${inter.variable} h-full antialiased`}>
      <body className={`${notoSansKr.className} flex min-h-full flex-col`}>{children}</body>
    </html>
  );
}
