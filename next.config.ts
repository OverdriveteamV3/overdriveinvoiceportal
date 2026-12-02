import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["sharp"],
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
};

export default nextConfig;
