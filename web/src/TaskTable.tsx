import { useEffect, useState } from "react";
import { api, ApiError } from "./api";

export type Task = {
  id: string;
  title: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  assigneeId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  version: number;
};

type Page = { tasks: Task[]; nextCursor: string | null };

export default function TaskTable({
  projectId,
  onOpenTask,
}: {
  projectId: string;
  onOpenTask: (t: Task) => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  function query(extra?: string) {
    const p = new URLSearchParams({ limit: "20" });
    if (status) p.set("status", status);
    if (priority) p.set("priority", priority);
    if (extra) p.set("cursor", extra);
    return `/projects/${projectId}/tasks?${p}`;
  }

  // Reload from the first page whenever a filter changes.
  useEffect(() => {
    setLoading(true);
    setError("");
    api<Page>(query())
      .then((d) => {
        setTasks(d.tasks);
        setCursor(d.nextCursor);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Network error"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, status, priority]);

  async function loadMore() {
    if (!cursor) return;
    try {
      const d = await api<Page>(query(cursor));
      setTasks((prev) => [...prev, ...d.tasks]);
      setCursor(d.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  return (
    <div>
      <div style={{ display: "flex", gap: 8, margin: "12px 0" }}>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="todo">To do</option>
          <option value="in_progress">In progress</option>
          <option value="done">Done</option>
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">All priorities</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
      </div>

      {error && <p style={{ color: "crimson" }}>{error}</p>}
      {loading ? (
        <p>Loading...</p>
      ) : tasks.length === 0 ? (
        <p>No tasks match.</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ textAlign: "left" }}>
              <th>Title</th>
              <th>Status</th>
              <th>Priority</th>
              <th>Assignee</th>
              <th>Due</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id} onClick={() => onOpenTask(t)} style={{ cursor: "pointer" }}>
                <td>{t.title}</td>
                <td>{t.status.replace("_", " ")}</td>
                <td>{t.priority}</td>
                <td>{t.assigneeName ?? "—"}</td>
                <td>{t.dueDate ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {cursor && <button onClick={loadMore} style={{ marginTop: 12 }}>Load more</button>}
    </div>
  );
}