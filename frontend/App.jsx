import { useEffect, useState } from 'react';
import {
  cancelTask as cancelTaskRequest,
  createTask as createTaskRequest,
  getMe,
  getTasks,
  login as loginRequest,
  register as registerRequest,
} from './ApiClient.jsx';

const ACTIVE_STATUSES = new Set(['queued', 'running']);
const STATUS_LABELS = {
  completed: 'Завершено',
  failed: 'Помилка',
  cancelled: 'Скасовано',
  running: 'Виконується',
  queued: 'У черзі',
};

function getErrorMessage(error, fallback) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    return detail.map((item) => item.msg || String(item)).join(', ');
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function useAuth() {
  const [token, setToken] = useState(() => localStorage.getItem('access_token') || '');
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;

    if (!token) {
      localStorage.removeItem('access_token');
      setUser(null);
      setIsLoading(false);
      return () => {
        active = false;
      };
    }

    localStorage.setItem('access_token', token);
    setIsLoading(true);
    getMe()
      .then((response) => {
        if (active) setUser(response.data);
      })
      .catch((error) => {
        if (!active) return;
        localStorage.removeItem('access_token');
        setToken('');
        setUser(null);
        setAuthError(getErrorMessage(error, 'Не вдалося перевірити авторизацію.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const login = async (username, password) => {
    setAuthError('');
    const response = await loginRequest(username, password);
    setIsLoading(true);
    setToken(response.data.access_token);
  };

  const register = async (username, password) => {
    setAuthError('');
    return registerRequest(username, password);
  };

  const logout = () => {
    setToken('');
    setUser(null);
    setAuthError('');
  };

  return {
    token,
    user,
    authError,
    isLoading,
    login,
    register,
    logout,
    clearAuthError: () => setAuthError(''),
    setAuthError,
  };
}

function useTasks(token) {
  const [tasks, setTasks] = useState([]);
  const [taskError, setTaskError] = useState('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let intervalId;

    if (!token) {
      setTasks([]);
      setTaskError('');
      setIsLoading(false);
      return () => {
        active = false;
      };
    }

    setIsLoading(true);
    const loadTasks = async (showErrors) => {
      try {
        const response = await getTasks();
        if (!active) return;
        setTasks(response.data);
        setTaskError('');
      } catch (error) {
        if (active && showErrors) {
          setTaskError(getErrorMessage(error, 'Не вдалося завантажити задачі.'));
        }
      } finally {
        if (active && showErrors) setIsLoading(false);
      }
    };

    loadTasks(true);
    intervalId = window.setInterval(() => loadTasks(false), 1000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [token]);

  const reloadTasks = async () => {
    const response = await getTasks();
    setTasks(response.data);
    setTaskError('');
  };

  const createTask = async (equations) => {
    setTaskError('');
    try {
      const response = await createTaskRequest(equations);
      await reloadTasks();
      return response.data;
    } catch (error) {
      setTaskError(getErrorMessage(error, 'Не вдалося створити задачу.'));
      throw error;
    }
  };

  const cancelTask = async (taskId) => {
    setTaskError('');
    try {
      await cancelTaskRequest(taskId);
      await reloadTasks();
    } catch (error) {
      setTaskError(getErrorMessage(error, 'Не вдалося скасувати задачу.'));
      throw error;
    }
  };

  return { tasks, taskError, isLoading, createTask, cancelTask };
}

function BackendInfo() {
  const [backend, setBackend] = useState(null);

  useEffect(() => {
    const backendUrl = import.meta.env.VITE_BACKEND_URL || '/api';
    const endpoint = `${backendUrl.replace(/\/$/, '')}/`;
    fetch(endpoint)
      .then((response) => {
        if (!response.ok) throw new Error(`Request failed: ${response.status}`);
        return response.json();
      })
      .then(setBackend)
      .catch((error) => console.error('Unable to fetch backend information:', error));
  }, []);

  return (
    <div className="backend-info">
      {backend
        ? <>Сервер: <span className="node-tag">{backend.backend}</span> · порт {backend.server_port}</>
        : 'Інформація про сервер недоступна'}
    </div>
  );
}

function AuthForm({ auth, onLogin, onRegister }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    auth.clearAuthError();
    setNotice('');
    setIsSubmitting(true);
    try {
      if (mode === 'register') {
        await onRegister(username, password);
        setMode('login');
        setPassword('');
        setNotice('Обліковий запис створено. Тепер увійдіть.');
      } else {
        await onLogin(username, password);
        setPassword('');
      }
    } catch (error) {
      auth.setAuthError(getErrorMessage(error, 'Помилка авторизації.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-wrapper">
      <section className="card auth-card">
        <h1>{mode === 'login' ? 'Вхід у систему' : 'Реєстрація'}</h1>
        <p className="subtitle">Обчислювальний кластер розв’язання систем рівнянь</p>
        {auth.authError && <div className="alert-danger" role="alert">{auth.authError}</div>}
        {notice && <div className="alert-success" role="status">{notice}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="username">Ім’я користувача</label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor="password">Пароль</label>
            <input
              id="password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={isSubmitting}>
            {isSubmitting
              ? 'Зачекайте…'
              : mode === 'login' ? 'Увійти' : 'Створити обліковий запис'}
          </button>
        </form>

        <div className="auth-toggle">
          {mode === 'login' ? 'Ще не маєте облікового запису? ' : 'Вже маєте обліковий запис? '}
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              auth.clearAuthError();
              setNotice('');
            }}
          >
            {mode === 'login' ? 'Зареєструватися' : 'Увійти'}
          </button>
        </div>
      </section>
    </main>
  );
}

function TaskResult({ task }) {
  if (!task.result) return <span>-</span>;
  if (task.status !== 'completed') {
    return <pre className="task-result">{task.result}</pre>;
  }

  try {
    const result = JSON.parse(task.result);
    return (
      <div className="task-result">
        {Object.entries(result).map(([key, value]) => (
          <div key={key}>
            {key} = {typeof value === 'number' ? value.toFixed(2) : String(value)}
          </div>
        ))}
      </div>
    );
  } catch {
    return <pre className="task-result result-error">{task.result}</pre>;
  }
}

function Dashboard({ auth, tasksState }) {
  const { tasks, taskError, isLoading, createTask, cancelTask } = tasksState;
  const [equationsText, setEquationsText] = useState('x + y = 10');
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cancellingTaskId, setCancellingTaskId] = useState(null);
  const selectedTask = tasks.find((task) => task.id === selectedTaskId);

  const handleCreateTask = async (event) => {
    event.preventDefault();
    const equations = equationsText
      .split(/\r?\n/)
      .map((equation) => equation.trim())
      .filter(Boolean);
    if (equations.length === 0) {
      window.alert('Введіть хоча б одне рівняння.');
      return;
    }

    setIsSubmitting(true);
    try {
      const task = await createTask(equations);
      setEquationsText('');
      setSelectedTaskId(task.id);
    } catch {
      // The hook stores and displays the server error.
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelTask = async (taskId) => {
    setCancellingTaskId(taskId);
    try {
      await cancelTask(taskId);
    } catch {
      // The hook stores and displays the server error.
    } finally {
      setCancellingTaskId(null);
    }
  };

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1>Розв’язувач систем рівнянь</h1>
          <p className="subtitle">Користувач: {auth.user.username}</p>
          <BackendInfo />
        </div>
        <button type="button" onClick={auth.logout} className="btn btn-outline">Вийти</button>
      </header>

      {taskError && <div className="alert-danger" role="alert">{taskError}</div>}

      <div className="grid">
        <section className="card">
          <h2>Нова задача</h2>
          <p className="description">Введіть систему рівнянь, по одному на рядок. Дозволено до 7 рівнянь і 5 змінних.</p>
          <form onSubmit={handleCreateTask}>
            <div className="form-group">
              <label htmlFor="equations">Рівняння</label>
              <textarea
                id="equations"
                rows="6"
                value={equationsText}
                onChange={(event) => setEquationsText(event.target.value)}
                placeholder={'Наприклад:\nx + y = 10\ny - x = 2'}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
              {isSubmitting ? 'Створення…' : 'Запустити задачу'}
            </button>
          </form>
        </section>

        <section className="card" aria-live="polite">
          <h2>Стан задачі</h2>
          {selectedTask ? (
            <div className="active-task-box">
              <div className="task-header">
                <div><strong>№:</strong> {tasks.length - tasks.indexOf(selectedTask)}</div>
                <span className={`status-pill status-${selectedTask.status}`}>
                  {STATUS_LABELS[selectedTask.status] || selectedTask.status}
                </span>
              </div>
              <p className="description">Рівняння: {selectedTask.equations.join('; ')}</p>
              <div className="progress-container">
                <div
                  className={`progress-bar ${selectedTask.status === 'cancelled' ? 'progress-cancelled' : ''}`}
                  style={{ width: `${Math.min(100, Math.max(0, selectedTask.progress * 100))}%` }}
                />
              </div>
              <div className="progress-label">{(selectedTask.progress * 100).toFixed(1)}% виконано</div>
              <TaskResult task={selectedTask} />
              {ACTIVE_STATUSES.has(selectedTask.status) && (
                <button
                  type="button"
                  onClick={() => handleCancelTask(selectedTask.id)}
                  className="btn btn-danger"
                  disabled={cancellingTaskId === selectedTask.id}
                >
                  {cancellingTaskId === selectedTask.id ? 'Скасування…' : 'Скасувати задачу'}
                </button>
              )}
            </div>
          ) : (
            <div className="empty-state">Виберіть задачу з історії або створіть нову.</div>
          )}
        </section>
      </div>

      <section className="card table-card">
        <h2>Історія задач</h2>
        {isLoading ? (
          <div className="empty-state">Завантаження задач…</div>
        ) : tasks.length === 0 ? (
          <div className="empty-state">Історія порожня.</div>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>№</th>
                  <th>Рівняння</th>
                  <th>Статус</th>
                  <th>Прогрес</th>
                  <th>Результат</th>
                  <th>Створено</th>
                  <th>Дії</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task, index) => (
                  <tr key={task.id}>
                    <td>{tasks.length - index}</td>
                    <td className="equations-cell">{task.equations.join('; ')}</td>
                    <td>
                      <span className={`status-pill status-${task.status}`}>
                        {STATUS_LABELS[task.status] || task.status}
                      </span>
                    </td>
                    <td>{(task.progress * 100).toFixed(1)}%</td>
                    <td><TaskResult task={task} /></td>
                    <td>{task.created_at ? new Date(task.created_at).toLocaleString('uk-UA') : '—'}</td>
                    <td className="table-actions">
                      <button
                        type="button"
                        className="btn btn-small btn-outline"
                        onClick={() => setSelectedTaskId(task.id)}
                      >
                        Переглянути
                      </button>
                      {ACTIVE_STATUSES.has(task.status) && (
                        <button
                          type="button"
                          className="btn btn-small btn-danger"
                          onClick={() => handleCancelTask(task.id)}
                          disabled={cancellingTaskId === task.id}
                        >
                          Скасувати
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

export default function App() {
  const auth = useAuth();
  const tasks = useTasks(auth.token);

  if (auth.isLoading) {
    return <main className="auth-wrapper"><p role="status">Завантаження…</p></main>;
  }
  if (!auth.user) {
    return <AuthForm auth={auth} onLogin={auth.login} onRegister={auth.register} />;
  }
  return <Dashboard auth={auth} tasksState={tasks} />;
}
