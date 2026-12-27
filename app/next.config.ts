/** Export a static private-workspace shell; user data is loaded only after browser authentication. */
import type { NextConfig } from "next";
import path from "node:path";
const config: NextConfig = {
  // Bundle the navigation styles shared with the public site outside app/.
  turbopack: { root: path.resolve(process.cwd(), "..") },
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};
export default config;
