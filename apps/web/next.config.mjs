import { readFileSync, writeFileSync } from "node:fs";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 3.0: kaldırılan rotalar Bugün'e yönlenir (eski yer imleri / PWA kısayolları boş sayfaya düşmesin)
  async redirects() {
    return [
      { source: "/atelier", destination: "/today", permanent: false },
      { source: "/atelier/:path*", destination: "/today", permanent: false },
    ];
  },
};

/**
 * Service worker sürümü her üretim derlemesinde kendiliğinden değişir (elle artırmak unutulunca iPad eski
 * önbelleği göstermeye devam ediyordu). Vercel'de sürüm = commit özeti; başka yerde derleme zamanı.
 * Damgalama başarısız olursa dosyadaki elle yazılmış sürüm geçerli kalır.
 */
function stampServiceWorker() {
  try {
    const file = new URL("./public/sw.js", import.meta.url);
    const src = readFileSync(file, "utf8");
    const id = (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 8) || Date.now().toString(36);
    const out = src.replace(/const VERSION = "[^"]*";/, `const VERSION = "b-${id}";`);
    if (out !== src) writeFileSync(file, out);
  } catch { /* damgalanamadı: elle sürüm kalır */ }
}

export default function config(phase) {
  if (phase === "phase-production-build") stampServiceWorker();
  return nextConfig;
}
