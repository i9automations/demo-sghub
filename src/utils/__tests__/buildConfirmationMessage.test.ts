import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildConfirmationMessage, copyToClipboard } from "../buildConfirmationMessage";

const sampleItems = [
  {
    sku: "SKU-001",
    quantity: 12,
    finalPrice: 4.5,
    tooling: null,
  },
];

describe("buildConfirmationMessage", () => {
  it("interpolates supplier name into 'Dear {name},' line", () => {
    const result = buildConfirmationMessage("Acme Corp", sampleItems);
    expect(result).toContain("Dear Acme Corp");
  });

  it("renders SKU, quantity, unit price, and subtotal", () => {
    const result = buildConfirmationMessage("Acme Corp", sampleItems);
    expect(result).toContain("SKU-001: 12 pcs");
    expect(result).toContain("US$ 4.50/pc");
    expect(result).toContain("US$ 54.00");
  });

  it("output contains 'Saint-Germain Purchasing Team'", () => {
    const result = buildConfirmationMessage("Acme Corp", sampleItems);
    expect(result).toContain("Saint-Germain Purchasing Team");
  });

  it("handles empty supplier name gracefully", () => {
    const result = buildConfirmationMessage("", sampleItems);
    expect(result).toContain("Dear ");
  });
});

describe("copyToClipboard", () => {
  beforeEach(() => {
    Object.defineProperty(global, "navigator", {
      value: { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } },
      writable: true,
      configurable: true,
    });
  });

  it("calls navigator.clipboard.writeText when available", async () => {
    await copyToClipboard("test text");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("test text");
  });

  it("falls back to execCommand when clipboard API throws", async () => {
    const mockExecCommand = vi.fn().mockReturnValue(true);
    const mockSelect = vi.fn();
    const mockTextarea = {
      value: "",
      style: { position: "", opacity: "" },
      select: mockSelect,
    };
    const mockBody = {
      appendChild: vi.fn(),
      removeChild: vi.fn(),
    };

    // Mock navigator to throw
    Object.defineProperty(global, "navigator", {
      value: {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      },
      writable: true,
      configurable: true,
    });

    // Mock document globals
    (global as any).document = {
      createElement: vi.fn().mockReturnValue(mockTextarea),
      execCommand: mockExecCommand,
      body: mockBody,
    };

    await copyToClipboard("fallback text");

    expect(mockExecCommand).toHaveBeenCalledWith("copy");

    // Restore
    delete (global as any).document;
  });
});
