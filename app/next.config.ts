/** Export a static private-workspace shell; user data is loaded only after browser authentication. */
import type { NextConfig } from "next";
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};
export default config;
