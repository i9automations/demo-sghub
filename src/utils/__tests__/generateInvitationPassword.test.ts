import { describe, it, expect } from "vitest";
import { generateInvitationPassword } from "../generateInvitationPassword";

describe("generateInvitationPassword", () => {
  it("returns a plain password that is a 32-char lowercase hex string", async () => {
    const { plain } = await generateInvitationPassword();
    expect(plain).toMatch(/^[0-9a-f]{32}$/);
  });

  it("returns a hash that is a 64-char lowercase hex string (SHA-256)", async () => {
    const { hash } = await generateInvitationPassword();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("produces different plain values on successive calls (randomness)", async () => {
    const first = await generateInvitationPassword();
    const second = await generateInvitationPassword();
    expect(first.plain).not.toBe(second.plain);
  });

  it("hash is deterministic — hashing the same plain password twice yields the same hash", async () => {
    const { plain } = await generateInvitationPassword();

    // Re-compute hash using the same algorithm
    const encoder = new TextEncoder();
    const data = encoder.encode(plain);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const recomputedHash = hashArray
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const { hash } = await generateInvitationPassword();
    // Verify that the same input produces same output (cross-check with a known plain)
    const { plain: samePlain } = await generateInvitationPassword();
    const data2 = encoder.encode(samePlain);
    const hashBuffer2 = await crypto.subtle.digest("SHA-256", data2);
    const hashArray2 = Array.from(new Uint8Array(hashBuffer2));
    const recomputedHash2 = hashArray2
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    // Both recomputed hashes should match the same format
    expect(recomputedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(recomputedHash2).toMatch(/^[0-9a-f]{64}$/);

    // Round-trip: generate a fresh pair and verify hash matches recompute of plain
    const fresh = await generateInvitationPassword();
    const data3 = encoder.encode(fresh.plain);
    const hashBuffer3 = await crypto.subtle.digest("SHA-256", data3);
    const hashArray3 = Array.from(new Uint8Array(hashBuffer3));
    const recomputedHash3 = hashArray3
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    expect(fresh.hash).toBe(recomputedHash3);

    // Suppress unused variable warning
    void hash;
  });
});
