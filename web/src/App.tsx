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
  const [task, setTask] = useState<Task | null>(null);
  const [email, setEmail] = useState("alice@demo.example.com");
  const [password, setPassword] = useState("demo-password-123");
  const [error, setError] = useState("");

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
    setTask(null);
  }

  if (checking) return <p style={{ padding: 24 }}>Loading...</p>;

  if (!user) {
    return (
      <form className="auth-card" onSubmit={login}>
        <h1>Project Tracker</h1>
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
        />
        <button className="primary" type="submit">Log in</button>
        {error && <p className="error">{error}</p>}
      </form>
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">Project Tracker</span>
          <span className="topbar-user">
            {user.name} <button onClick={logout}>Log out</button>
          </span>
        </div>
      </header>
      <main className="container">
        {project ? (
          <div>
            <button
              className="link"
              onClick={() => {
                setProject(null);
                setTask(null);
              }}
            >
              ← Back to projects
            </button>
            <h2 style={{ marginTop: 12 }}>{project.name}</h2>
            {task ? (
              <div>
                <button className="link" onClick={() => setTask(null)}>← Back to tasks</button>
                <div style={{ marginTop: 12 }}>
                  <TaskDetail projectId={project.id} taskId={task.id} />
                </div>
              </div>
            ) : (
              <TaskTable projectId={project.id} role={project.role} onOpenTask={setTask} />
            )}
          </div>
        ) : (
          <ProjectList onOpen={setProject} />
        )}
      </main>
    </>
  );
}