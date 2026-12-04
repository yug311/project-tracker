import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import type { Task } from "./TaskTable";

type Comment = { id: string; body: string; authorName: string; createdAt: string };
type Activity = {
  id: string;
  action: string;
  actorName: string;
  details: { from?: string; to?: string; fields?: string[] } | null;
  createdAt: string;
};

// Mirrors the server's state machine (the server still enforces it).
const nextStatuses: Record<Task["status"], Task["status"][]> = {
  todo: ["in_progress"],
  in_progress: ["todo", "done"],
  done: ["in_progress"],
};

function describe(a: Activity) {
  switch (a.action) {
    case "task_created":
      return "created the task";
    case "status_changed":
      return `moved it from ${a.details?.from} to ${a.details?.to}`;
    case "task_assigned":
      return "changed the assignee";
    case "task_updated":
      return `edited ${(a.details?.fields ?? []).join(", ")}`;
    case "comment_added":
      return "added a comment";
    case "comment_deleted":
      return "deleted a comment";
    default:
      return a.action;
  }
}

export default function TaskDetail({ projectId, taskId }: { projectId: string; taskId: string }) {
  const base = `/projects/${projectId}/tasks/${taskId}`;
  const [task, setTask] = useState<Task | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  async function load() {
    try {
      const [t, c, a] = await Promise.all([
        api<{ task: Task }>(base),
        api<{ comments: Comment[] }>(`${base}/comments`),
        api<{ activity: Activity[] }>(`${base}/activity`),
      ]);
      setTask(t.task);
      setComments(c.comments);
      setActivity(a.activity);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  async function changeStatus(status: string) {
    if (!task) return;
    setError("");
    try {
      await api(base, { method: "PATCH", body: { version: task.version, status } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
    await load(); // reload either way, so a 409 shows the latest version
  }

  async function addComment(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setError("");
    try {
      await api(`${base}/comments`, { method: "POST", body: { body } });
      setBody("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  if (!task) return error ? <p className="error">{error}</p> : <p>Loading...</p>;

  return (
    <div className="card">
      <h3>{task.title}</h3>
      {error && <p className="error">{error}</p>}
      <p>
        Status: <strong>{task.status.replace("_", " ")}</strong>{" "}
        <select value="" onChange={(e) => e.target.value && changeStatus(e.target.value)}>
          <option value="">Move to...</option>
          {nextStatuses[task.status].map((s) => (
            <option key={s} value={s}>{s.replace("_", " ")}</option>
          ))}
        </select>
      </p>
      <p>
        Priority: {task.priority} · Assignee: {task.assigneeName ?? "—"} · Due: {task.dueDate ?? "—"}
      </p>

      <h4>Comments</h4>
      {comments.length === 0 && <p>No comments yet.</p>}
      <ul>
        {comments.map((c) => (
          <li key={c.id}>
            <strong>{c.authorName}</strong>: {c.body}
          </li>
        ))}
      </ul>
      <form onSubmit={addComment} style={{ display: "flex", gap: 8 }}>
        <input value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a comment" />
        <button type="submit">Post</button>
      </form>

      <h4>Activity</h4>
      <ul>
        {activity.map((a) => (
          <li key={a.id}>
            <strong>{a.actorName}</strong> {describe(a)}{" "}
            <small>({new Date(a.createdAt).toLocaleString()})</small>
          </li>
        ))}
      </ul>
    </div>
  );
}