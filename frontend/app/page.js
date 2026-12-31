'use client';

import { useCallback, useEffect, useState } from 'react';

export default function Home() {
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadTasks = useCallback(async () => {
    try {
      setError('');
      const response = await fetch('/api/tasks', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load tasks');
      setTasks(body.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadTasks(); }, [loadTasks]);

  async function addTask(event) {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim() }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to create task');
      setTitle('');
      await loadTasks();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleTask(task) {
    setError('');
    try {
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_done: !task.is_done }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to update task');
      await loadTasks();
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteTask(id) {
    setError('');
    try {
      const response = await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to delete task');
      await loadTasks();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <main className="shell">
      <section className="hero">
        <span className="eyebrow">KUBERNETES LEARNING PROJECT</span>
        <h1>Mini Task Manager</h1>
        <p>A tiny app with a real three-tier architecture: Next.js, PHP API and MySQL.</p>
      </section>

      <section className="panel">
        <h2>Add a task</h2>
        <form onSubmit={addTask} className="add-form">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Learn Kubernetes Services"
            maxLength={160}
            aria-label="Task title"
          />
          <button disabled={busy || !title.trim()}>{busy ? 'Adding…' : 'Add task'}</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
      </section>

      <section className="panel">
        <div className="list-heading">
          <h2>Your tasks</h2>
          <span className="count">{tasks.length} total</span>
        </div>
        {loading ? <p className="muted">Loading tasks…</p> :
          tasks.length === 0 ? <p className="muted">No tasks yet. Add your first one above.</p> :
          <ul className="task-list">
            {tasks.map((task) => (
              <li key={task.id} className={task.is_done ? 'task done' : 'task'}>
                <label>
                  <input
                    type="checkbox"
                    checked={task.is_done}
                    onChange={() => toggleTask(task)}
                  />
                  <span>{task.title}</span>
                </label>
                <button className="delete" onClick={() => deleteTask(task.id)} aria-label={`Delete ${task.title}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        }
      </section>

      <footer>Browser → Next.js → PHP → MySQL</footer>
    </main>
  );
}
