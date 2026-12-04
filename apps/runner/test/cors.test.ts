import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createServer, type ServerDeps } from "../src/http/server.js";

// The browser's preflight for @x402/fetch's paid retry must pass, or the signed payment never leaves
// the page ("Failed to fetch"). Found live with HashPack on Nov 22, 2026.
describe("CORS preflight for x402 browser payments", () => {
  it("allows every header @x402/fetch sends on its paid retry, for the configured web origin only", async () => {
    const origin = "http://localhost:3000"; // hardcode-ok: test origin
    // Preflight is answered before any route runs, so the other dependencies are never touched.
    const app = createServer({ webOrigins: [origin], subscribe: () => () => {}, viewCacheMs: 0, wallets: async () => [], log: () => {} } as unknown as ServerDeps);
    const server = app.listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/arenas/1/attempts`;
    try {
      const ok = await fetch(url, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "access-control-expose-headers,content-type,payment-signature" },
      });
      expect(ok.status).toBe(204);
      expect(ok.headers.get("access-control-allow-origin")).toBe(origin);
      const allowed = (ok.headers.get("access-control-allow-headers") ?? "").split(",").map((h) => h.trim().toLowerCase());
      for (const h of ["access-control-expose-headers", "content-type", "payment-signature", "x-payment"]) expect(allowed).toContain(h);
      expect(ok.headers.get("access-control-expose-headers")).toMatch(/payment-required/);

      const other = await fetch(url, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
      expect(other.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      server.close();
    }
  });
});
