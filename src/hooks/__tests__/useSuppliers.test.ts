import { describe, it } from "vitest";

describe("useSuppliers", () => {
  it.todo("fetches suppliers ordered by name (SUPP-01)");
  it.todo("returns SGSupplier[] with correct shape (SUPP-01)");
});

describe("useCreateSupplier", () => {
  it.todo("inserts supplier with is_active: true and returns created row (SUPP-01)");
  it.todo("invalidates sg-suppliers query on success (SUPP-01)");
});

describe("useUpdateSupplier", () => {
  it.todo("patches supplier fields and sets updated_at (SUPP-01)");
});

describe("useToggleSupplierActive", () => {
  it.todo("toggles is_active and invalidates cache (SUPP-01)");
});

describe("supplier filtering (client-side)", () => {
  it.todo("filters by active status (SUPP-02)");
  it.todo("filters by inactive status (SUPP-02)");
  it.todo("filters by search query on name and contact_name (SUPP-02)");
});
