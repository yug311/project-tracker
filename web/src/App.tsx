import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import ProjectList from "./ProjectList";
import TaskTable, { type Task } from "./TaskTable";
import TaskDetail from "./TaskDetail";

type User = { id: string; email: string; name: string };
type Project = { id: string; name: string; description: string | null; role: string };

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [project, setProject] = useState<Project | null>(null);
  const [email, setEmail] = useState("alice@demo.example.com");
  const [password, setPassword] = useState("demo-password-123");
  const [error, setError] = useState("");
  const [task, setTask] = useState<Task | null>(null);

  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const data = await api<{ user: User }>("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      setUser(data.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Network error");
    }
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    setUser(null);
    setProject(null);
  }

  if (checking) return <p>Loading...</p>;

  if (!user) {
    return (
      <form onSubmit={login} style={{ maxWidth: 320, margin: "4rem auto", display: "grid", gap: 8 }}>
        <h1>Log in</h1>
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
        />
        <button type="submit">Log in</button>
        {error && <p style={{ color: "crimson" }}>{error}</p>}
      </form>
    );
  }

  return (
    <div style={{ maxWidth: 900, margin: "2rem auto", padding: "0 1rem" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong>Project Tracker</strong>
        <span>
          {user.name} <button onClick={logout}>Log out</button>
        </span>
      </header>
      <hr />
      {project ? (
        <div>
          <button onClick={() => { setProject(null); setTask(null); }}>← Back to projects</button>
          <h2>{project.name}</h2>
          {task ? (
            <div>
              <button onClick={() => setTask(null)}>← Back to tasks</button>
              <TaskDetail projectId={project.id} taskId={task.id} />
            </div>
          ) : (
            <TaskTable projectId={project.id} onOpenTask={setTask} />
          )}
        </div>
      ) : (
        <ProjectList onOpen={setProject} />
      )}
    </div>
  );
}