export type Role = "owner" | "admin" | "member";

export type Action =
  | "project:view"
  | "project:edit"
  | "project:delete"
  | "member:manage"
  | "member:change_role"
  | "task:create"
  | "task:edit"
  | "task:change_status"
  | "task:assign"
  | "task:delete"
  | "comment:create"
  | "comment:delete";

// Some actions depend on who owns the thing, not just the role.
export type Resource = {
  // The user who created the task or comment.
  createdBy?: string;
  // The user the task is assigned to (tasks only).
  assigneeId?: string | null;
};

export function can(
  role: Role,
  action: Action,
  userId: string,
  resource: Resource = {}
): boolean {
  // Owner: allowed to do everything.
  if (role === "owner") {
    return true;
  }

  if (role === "admin") {
    // Admins can do everything except delete the project
    // and change a member's role.
    return action !== "project:delete" && action !== "member:change_role";
  }

  // role === "member"
  switch (action) {
    case "project:view":
    case "task:create":
    case "comment:create":
      return true;

    case "task:edit":
    case "task:change_status":
      // Only tasks the member created or is assigned to.
      return resource.createdBy === userId || resource.assigneeId === userId;

    case "comment:delete":
      // Only their own comments.
      return resource.createdBy === userId;

    default:
      // Everything else is denied by default.
      return false;
  }
}