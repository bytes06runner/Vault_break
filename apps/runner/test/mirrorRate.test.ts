import { expect, it, vi } from "vitest";
import { MirrorClient } from "../src/hedera/mirror.js";

it("switches to the published next rate at the expiry boundary and rejects an expired pair", async () => {
  const fetchImpl = vi.fn(async () => Response.json({
    current_rate: { cent_equivalent: 100, hbar_equivalent: 10, expiration_time: 1_100 },
    next_rate: { cent_equivalent: 120, hbar_equivalent: 10, expiration_time: 1_200 },
    timestamp: "1000.000000000",
  }));
  const mirror = new MirrorClient("https://mirror.example", fetchImpl);
  expect(await mirror.exchangeRateWithExpiry("1099.999999999")).toMatchObject({ centEquivalent: 100, expiresAtMs: 1_100_000 });
  expect(await mirror.exchangeRateWithExpiry("1100")).toMatchObject({ centEquivalent: 120, expiresAtMs: 1_200_000 });
  await expect(mirror.exchangeRateWithExpiry("1200")).rejects.toThrow("exchange rate has expired");
});
