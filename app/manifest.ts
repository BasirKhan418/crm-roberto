import type { MetadataRoute } from "next";

import { PWA_BACKGROUND_COLOR, PWA_THEME_COLOR } from "@/lib/pwa/constants";

/**
 * M05/B4: web app manifest (served at /manifest.webmanifest, bypasses the auth proxy). start_url /dashboard: the
 * proxy sends each role to its own landing (technicians to /field from M05/F3). No offline mode (M05 §1).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ROBY-HUB",
    short_name: "ROBY-HUB",
    description: "ROBY-HUB: clients, quotes, projects, planning and site checklists.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: PWA_BACKGROUND_COLOR,
    theme_color: PWA_THEME_COLOR,
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
