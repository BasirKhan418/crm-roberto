import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.join(__dirname),
  },
  // M04: pdfjs-dist (legacy Node build) and tesseract.js load workers/fonts from their package folders at runtime.
  serverExternalPackages: ["pdfjs-dist", "pdf-to-img", "tesseract.js", "mammoth"],
  allowedDevOrigins: ['192.168.0.192','10.103.50.36'],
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
