import { readdirSync } from "node:fs";
import { sep } from "node:path";

// The public repository omits licensed recordings and the Echo sticker sheet.
// Check once per build so the browser can go straight to the built-in fallbacks.
const optionalMedia = readdirSync("public", { recursive: true })
  .map((file) => "/" + file.split(sep).join("/"))
  .filter((path) => path.endsWith(".mp3") || path === "/assets/22-echo/faces.webp")
  .sort();

/** A static site: every day is plain files, so it can be hosted anywhere. @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_OPTIONAL_MEDIA: JSON.stringify(optionalMedia) },
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true }
};

export default nextConfig;
