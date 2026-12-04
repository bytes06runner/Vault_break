import type { NextConfig } from "next";

// Optional: serve the runner API under a path of this site (one public origin, for example behind a
// single tunnel). Browsers then use NEXT_PUBLIC_RUNNER_URL = <public site URL><path>, and the web
// server forwards that path to RUNNER_URL.
const proxyPath = process.env.WEB_RUNNER_PROXY_PATH;
const runner = process.env.RUNNER_URL;
if (proxyPath && (!/^\/[a-z0-9-]+$/.test(proxyPath) || !runner)) {
  throw new Error("WEB_RUNNER_PROXY_PATH must look like /runner, and RUNNER_URL must be set");
}

const config: NextConfig = {
  // The shared workspace package ships TypeScript source.
  transpilePackages: ["@vaultbreak/shared", "@vaultbreak/sdk"],
  poweredByHeader: false,
  async rewrites() {
    return proxyPath && runner ? [{ source: `${proxyPath}/:path*`, destination: `${runner.replace(/\/+$/, "")}/:path*` }] : [];
  },
};

export default config;
