import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.join(__dirname),
  },
  // M04: pdfjs-dist (legacy Node build) and tesseract.js load workers/fonts from their package folders at runtime.
  // KI-004 (M09): @react-pdf/pdfkit must be the same module instance as the one @react-pdf/renderer (external by
  // Next's default list) loads, so lib/pdf/pdfkit-sync-deflate.ts patches the PDFReference the renderer uses.
  serverExternalPackages: ["pdfjs-dist", "pdf-to-img", "tesseract.js", "mammoth", "@react-pdf/pdfkit"],
  allowedDevOrigins: ['192.168.0.192','10.103.50.36'],
  // M05/B4: the service worker is always revalidated and may control the whole origin (scope "/").
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: '*.s3.*.amazonaws.com',
      },
      {
        protocol: 'https',
        hostname: '*.s3.amazonaws.com',
      },
    ],
  },
};

export default nextConfig;
