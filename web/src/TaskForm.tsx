import { useEffect, useState } from "react";
import { api, ApiError } from "./api";

type Member = { userId: string; name: string };

export default function TaskForm({
  projectId,
  role,
  onCreated,
}: {
  projectId: string;
  role: string;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("medium");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const canAssign = role === "owner" || role === "admin";

  useEffect(() => {
    if (!open || !canAssign) return;
    api<{ members: Member[] }>(`/projects/${projectId}/members`)
      .then((d) => setMembers(d.members))
      .catch(() => {});
  }, [open, canAssign, projectId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api(`/projects/${projectId}/tasks`, {
        method: "POST",
        body: {
          title,
          priority,
          ...(dueDate ? { dueDate } : {}),
          ...(assigneeId ? { assigneeId } : {}),
        },
      });
      setTitle("");
      setDueDate("");
      setAssigneeId("");
      setOpen(false);
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  if (!open) return <button className="primary" onClick={() => setOpen(true)}>+ New task</button>;

  return (
    <form onSubmit={submit} className="form-row">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" required />
      <select value={priority} onChange={(e) => setPriority(e.target.value)}>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      {canAssign && (
        <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
          <option value="">Unassigned</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>{m.name}</option>
          ))}
        </select>
      )}
      <button className="primary" type="submit">Create</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      {error && <span style={{ color: "crimson" }}>{error}</span>}
    </form>
  );
}