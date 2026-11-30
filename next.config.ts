import type { NextConfig } from "next";
const config: NextConfig = {
  output: "export",            // fully static: no server, nothing to attack at runtime
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true,
};
export default config;
