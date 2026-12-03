export type Status = "todo" | "in_progress" | "done";

// Allowed moves. Anything not listed here is rejected.
const allowed: Record<Status, Status[]> = {
  todo: ["in_progress"],
  in_progress: ["todo", "done"],
  done: ["in_progress"],
};

export function canTransition(from: Status, to: Status): boolean {
  return allowed[from].includes(to);
}