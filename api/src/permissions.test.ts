import { describe, it, expect } from "vitest";
import { can, type Action, type Role } from "./permissions.js";

const ME = "user-me";
const OTHER = "user-other";

const allActions: Action[] = [
  "project:view",
  "project:edit",
  "project:delete",
  "member:manage",
  "member:change_role",
  "task:create",
  "task:edit",
  "task:change_status",
  "task:assign",
  "task:delete",
  "comment:create",
  "comment:delete",
];

// Actions with no ownership condition: expected result per role.
const matrix: Record<string, Record<Role, boolean>> = {
  "project:view": { owner: true, admin: true, member: true },
  "project:edit": { owner: true, admin: true, member: false },
  "project:delete": { owner: true, admin: false, member: false },
  "member:manage": { owner: true, admin: true, member: false },
  "member:change_role": { owner: true, admin: false, member: false },
  "task:create": { owner: true, admin: true, member: true },
  "task:assign": { owner: true, admin: true, member: false },
  "task:delete": { owner: true, admin: true, member: false },
  "comment:create": { owner: true, admin: true, member: true },
};

describe("permission matrix (no ownership condition)", () => {
  for (const [action, expected] of Object.entries(matrix)) {
    for (const role of ["owner", "admin", "member"] as Role[]) {
      it(`${role} ${expected[role] ? "can" : "cannot"} ${action}`, () => {
        expect(can(role, action as Action, ME)).toBe(expected[role]);
      });
    }
  }
});

describe("ownership-dependent actions", () => {
  for (const action of ["task:edit", "task:change_status"] as Action[]) {
    it(`member can ${action} on a task they created`, () => {
      expect(can("member", action, ME, { createdBy: ME })).toBe(true);
    });
    it(`member can ${action} on a task assigned to them`, () => {
      expect(can("member", action, ME, { createdBy: OTHER, assigneeId: ME })).toBe(true);
    });
    it(`member cannot ${action} on someone else's task`, () => {
      expect(can("member", action, ME, { createdBy: OTHER, assigneeId: OTHER })).toBe(false);
    });
    it(`member cannot ${action} when no resource info is given`, () => {
      expect(can("member", action, ME)).toBe(false);
    });
    it(`admin and owner can ${action} on anyone's task`, () => {
      expect(can("admin", action, ME, { createdBy: OTHER })).toBe(true);
      expect(can("owner", action, ME, { createdBy: OTHER })).toBe(true);
    });
  }

  it("member can delete their own comment", () => {
    expect(can("member", "comment:delete", ME, { createdBy: ME })).toBe(true);
  });
  it("member cannot delete someone else's comment", () => {
    expect(can("member", "comment:delete", ME, { createdBy: OTHER })).toBe(false);
  });
  it("admin and owner can delete anyone's comment", () => {
    expect(can("admin", "comment:delete", ME, { createdBy: OTHER })).toBe(true);
    expect(can("owner", "comment:delete", ME, { createdBy: OTHER })).toBe(true);
  });
});

describe("coverage", () => {
  it("every action is covered by the matrix or the ownership tests", () => {
    const ownership = ["task:edit", "task:change_status", "comment:delete"];
    for (const action of allActions) {
      expect(action in matrix || ownership.includes(action)).toBe(true);
    }
  });
});