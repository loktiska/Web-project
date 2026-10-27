import { useCallback, useEffect, useState } from 'react';
import api from './api.jsx';

const TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'];
const ACTIVE_STATUSES = ['queued', 'running'];

function getErrorMessage(error, fallback) {
  const detail = error.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map((item) => item.msg || String(item)).join(', ');
  }
  return fallback;
}

function formatResult(result) {
  if (!result) return '';
  try {
    return JSON.stringify(JSON.parse(result), null, 2);
  } catch {
    return result;
  }
}

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('uk-UA');
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('access_token') || '');
  const [authMode, setAuthMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [equations, setEquations] = useState(['x + y = 10']);
  const [activeTask, setActiveTask] = useState(null);
  const [history, setHistory] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const fetchHistory = useCallback(async () => {
    const response = await api.get('/tasks');
    setHistory(response.data);
  }, []);

  useEffect(() => {
    const handleExpired = () => {
      localStorage.removeItem('access_token');
      setToken('');
      setActiveTask(null);
      setHistory([]);
      setErrorMsg('Сесія закінчилась. Будь ласка, авторизуйтесь знову.');
    };
    window.addEventListener('auth-expired', handleExpired);
    return () => window.removeEventListener('auth-expired', handleExpired);
  }, []);

  useEffect(() => {
    if (!token) return;
    fetchHistory().catch((error) => {
      setErrorMsg(getErrorMessage(error, 'Не вдалося завантажити історію задач'));
    });
  }, [token, fetchHistory]);

  useEffect(() => {
    if (!activeTask || !ACTIVE_STATUSES.includes(activeTask.status)) return undefined;

    let intervalId;
    let stopped = false;
    const pollTask = async () => {
      try {
        const response = await api.get(`/tasks/${activeTask.id}`);
        if (stopped) return;
        setActiveTask(response.data);
        if (TERMINAL_STATUSES.includes(response.data.status)) {
          window.clearInterval(intervalId);
          fetchHistory().catch((error) => {
            setErrorMsg(getErrorMessage(error, 'Не вдалося оновити історію задач'));
          });
        }
      } catch (error) {
        if (stopped) return;
        window.clearInterval(intervalId);
        setErrorMsg(getErrorMessage(error, 'Не вдалося оновити стан задачі'));
      }
    };

    intervalId = window.setInterval(pollTask, 1000);
    return () => {
      stopped = true;
      window.clearInterval(intervalId);
    };
  }, [activeTask?.id, activeTask?.status, fetchHistory]);

  const handleAuth = async (event) => {
    event.preventDefault();
    setErrorMsg('');
    setNotice('');
    setSubmitting(true);
    try {
      if (authMode === 'register') {
        await api.post('/register', { username, password });
        setAuthMode('login');
        setNotice('Обліковий запис створено. Тепер увійдіть.');
        return;
      }

      const formData = new URLSearchParams();
      formData.set('username', username);
      formData.set('password', password);
      const response = await api.post('/token', formData);
      localStorage.setItem('access_token', response.data.access_token);
      setToken(response.data.access_token);
      setPassword('');
    } catch (error) {
      setErrorMsg(getErrorMessage(error, 'Помилка авторизації'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('access_token');
    setToken('');
    setActiveTask(null);
    setHistory([]);
    setErrorMsg('');
    setNotice('');
  };

  const validateEquations = () => {
    if (equations.length < 1 || equations.length > 7) {
      setErrorMsg('Потрібно вказати від 1 до 7 рівнянь.');
      return false;
    }
    if (equations.some((equation) => !equation.trim() || (equation.match(/=/g) || []).length !== 1)) {
      setErrorMsg("Кожне рівняння має містити рівно один знак '='.");
      return false;
    }
    const variables = new Set(equations.join(' ').match(/[A-Za-z]\w*/g) || []);
    if (variables.size > 5) {
      setErrorMsg(`Дозволено не більше 5 змінних (знайдено ${variables.size}).`);
      return false;
    }
    return true;
  };

  const handleCreateTask = async (event) => {
    event.preventDefault();
    setErrorMsg('');
    setNotice('');
    if (!validateEquations()) return;

    setSubmitting(true);
    try {
      const response = await api.post('/tasks', {
        equations: equations.map((equation) => equation.trim()),
      });
      setActiveTask(response.data);
      await fetchHistory();
    } catch (error) {
      setErrorMsg(getErrorMessage(error, 'Помилка створення задачі'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelTask = async (taskId) => {
    setCancelling(true);
    setErrorMsg('');
    try {
      await api.post(`/tasks/${taskId}/cancel`);
      setActiveTask((current) => (
        current?.id === taskId ? { ...current, status: 'cancelled' } : current
      ));
      await fetchHistory();
    } catch (error) {
      setErrorMsg(getErrorMessage(error, 'Не вдалося скасувати задачу'));
    } finally {
      setCancelling(false);
    }
  };

  const handleSelectTask = async (taskId) => {
    setErrorMsg('');
    try {
      const response = await api.get(`/tasks/${taskId}`);
      setActiveTask(response.data);
    } catch (error) {
      setErrorMsg(getErrorMessage(error, 'Не вдалося завантажити задачу'));
    }
  };

  const updateEquation = (index, value) => {
    setEquations((current) => current.map((equation, itemIndex) => (
      itemIndex === index ? value : equation
    )));
  };

  if (!token) {
    return (
      <main className="auth-wrapper">
        <section className="card auth-card">
          <h1>{authMode === 'login' ? 'Вхід у систему' : 'Реєстрація'}</h1>
          <p className="subtitle">Обчислювальний кластер розв’язання систем рівнянь</p>
          {errorMsg && <div className="alert alert-danger" role="alert">{errorMsg}</div>}
          {notice && <div className="alert alert-success" role="status">{notice}</div>}

          <form onSubmit={handleAuth}>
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
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting ? 'Зачекайте…' : authMode === 'login' ? 'Увійти' : 'Створити обліковий запис'}
            </button>
          </form>

          <div className="auth-toggle">
            {authMode === 'login' ? 'Ще не маєте облікового запису? ' : 'Вже маєте обліковий запис? '}
            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'register' : 'login');
                setErrorMsg('');
                setNotice('');
              }}
            >
              {authMode === 'login' ? 'Зареєструватися' : 'Увійти'}
            </button>
          </div>
        </section>
      </main>
    );
  }

  const progressPercent = Math.min(100, Math.max(0, (activeTask?.progress || 0) * 100));

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1>Розв’язувач систем рівнянь</h1>
          <p className="subtitle">Створення та відстеження задач обчислення</p>
        </div>
        <button type="button" onClick={handleLogout} className="btn btn-outline">Вийти</button>
      </header>

      {errorMsg && <div className="alert alert-danger" role="alert">{errorMsg}</div>}

      <div className="grid">
        <section className="card">
          <h2>Нова задача</h2>
          <p className="description">Введіть систему рівнянь. Дозволено до 7 рівнянь і 5 змінних.</p>
          <form onSubmit={handleCreateTask}>
            {equations.map((equation, index) => (
              <div className="form-group equation-row" key={index}>
                <label htmlFor={`equation-${index}`}>Рівняння {index + 1}</label>
                <input
                  id={`equation-${index}`}
                  type="text"
                  value={equation}
                  onChange={(event) => updateEquation(index, event.target.value)}
                  placeholder="Наприклад: x + y = 10"
                  required
                />
                {equations.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-outline btn-small"
                    onClick={() => setEquations((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    aria-label={`Видалити рівняння ${index + 1}`}
                  >
                    Видалити
                  </button>
                )}
              </div>
            ))}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-outline"
                disabled={equations.length >= 7}
                onClick={() => setEquations((current) => [...current, ''])}
              >
                Додати рівняння
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Створення…' : 'Запустити задачу'}
              </button>
            </div>
          </form>
        </section>

        <section className="card" aria-live="polite">
          <h2>Стан задачі</h2>
          {activeTask ? (
            <div className="active-task-box">
              <div className="task-header">
                <div><strong>ID:</strong> <code>{activeTask.id}</code></div>
                <span className={`status-pill status-${activeTask.status}`}>{activeTask.status}</span>
              </div>
              <p className="description">Рівняння: {activeTask.equations?.join('; ')}</p>
              <div className="progress-container">
                <div
                  className={`progress-bar ${activeTask.status === 'cancelled' ? 'progress-cancelled' : ''}`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="progress-label">{progressPercent.toFixed(0)}% виконано</div>
              {activeTask.result && (
                <pre className="task-result">{formatResult(activeTask.result)}</pre>
              )}
              {ACTIVE_STATUSES.includes(activeTask.status) && (
                <button
                  type="button"
                  onClick={() => handleCancelTask(activeTask.id)}
                  className="btn btn-danger"
                  disabled={cancelling}
                >
                  {cancelling ? 'Скасування…' : 'Скасувати задачу'}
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
        {history.length === 0 ? (
          <div className="empty-state">Історія порожня.</div>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Рівняння</th>
                  <th>Статус</th>
                  <th>Прогрес</th>
                  <th>Створено</th>
                  <th>Дії</th>
                </tr>
              </thead>
              <tbody>
                {history.map((task) => (
                  <tr key={task.id}>
                    <td><code>{task.id}</code></td>
                    <td className="equations-cell">{task.equations.join('; ')}</td>
                    <td>
                      <span className={`status-pill status-${task.status}`}>{task.status}</span>
                    </td>
                    <td>{Math.round((task.progress || 0) * 100)}%</td>
                    <td>{formatDate(task.created_at)}</td>
                    <td className="table-actions">
                      <button
                        type="button"
                        className="btn btn-small btn-outline"
                        onClick={() => handleSelectTask(task.id)}
                      >
                        Переглянути
                      </button>
                      {ACTIVE_STATUSES.includes(task.status) && (
                        <button
                          type="button"
                          className="btn btn-small btn-danger"
                          onClick={() => handleCancelTask(task.id)}
                          disabled={cancelling}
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
