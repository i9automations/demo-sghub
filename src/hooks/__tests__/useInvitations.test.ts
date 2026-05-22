import { describe, it } from "vitest";

describe("useInvitations", () => {
  it.todo("fetches invitations for a process (PROC-04)");
  it.todo("returns empty array when no invitations exist for process (PROC-04)");
  it.todo("is disabled when processId is null (PROC-04)");
});

describe("useCreateInvitation", () => {
  it.todo("creates invitation with hashed password (never plain text) (PROC-04)");
  it.todo("returns portal URL with plain password in ?pw= param (PROC-04)");
  it.todo("invalidates sg-quote-invitations query on success (PROC-04)");
  it.todo("shows error toast on failure (PROC-04)");
});
