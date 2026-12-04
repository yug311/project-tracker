import { useEffect, useState } from "react";
import { api, ApiError } from "./api";

type Project = { id: string; name: string; description: string | null; role: string };

export default function ProjectList({ onOpen }: { onOpen: (p: Project) => void }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");

  async function load() {
    try {
      const data = await api<{ projects: Project[] }>("/projects");
      setProjects(data.projects);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await api("/projects", { method: "POST", body: { name } });
      setName("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  return (
    <div>
      <h2>Your projects</h2>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      {projects === null ? (
        <p>Loading...</p>
      ) : projects.length === 0 ? (
        <p>No projects yet.</p>
      ) : (
        <ul className="project-list">
        {projects.map((p) => (
            <li key={p.id}>
            <button className="link" onClick={() => onOpen(p)}>{p.name}</button>
            <span className="badge role">{p.role}</span>
            </li>
        ))}
        </ul>
      )}
      <form onSubmit={create} style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New project name" />
        <button className="primary" type="submit">Create</button>
      </form>
    </div>
  );
}