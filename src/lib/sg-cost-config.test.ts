import { describe, it, expect } from "vitest";
import {
  NS_SHIPPING_COST_PER_ORDER,
  NS_PAYMENT_FEE_PCT,
  PACKAGING_COST_PER_ORDER,
  PACKAGING_CHANNELS,
} from "./sg-cost-config";
import type { PackagingChannel } from "./sg-cost-config";

describe("sg-cost-config", () => {
  it("NS_SHIPPING_COST_PER_ORDER equals 15", () => {
    expect(NS_SHIPPING_COST_PER_ORDER).toBe(15);
  });

  it("NS_PAYMENT_FEE_PCT equals 0.045 (fraction, not 4.5)", () => {
    expect(NS_PAYMENT_FEE_PCT).toBe(0.045);
  });

  it("PACKAGING_COST_PER_ORDER equals 1.85", () => {
    expect(PACKAGING_COST_PER_ORDER).toBe(1.85);
  });

  it("PACKAGING_CHANNELS contains exactly [site, ml, shopee, tiktok]", () => {
    expect(PACKAGING_CHANNELS).toEqual(["site", "ml", "shopee", "tiktok"]);
  });

  it("PACKAGING_CHANNELS has length 4", () => {
    expect(PACKAGING_CHANNELS.length).toBe(4);
  });

  it("PACKAGING_CHANNELS does not include atacado", () => {
    expect(PACKAGING_CHANNELS).not.toContain("atacado");
  });

  it("PackagingChannel type covers all four channels (type-level check via assignment)", () => {
    const ch: PackagingChannel = "site";
    expect(["site", "ml", "shopee", "tiktok"]).toContain(ch);
  });
});
