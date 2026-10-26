import React, { useState, useEffect, useRef } from 'react';
import api from './api';

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('access_token') || '');
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  
  // Параметри задачі
  const [matrixSize, setMatrixSize] = useState(500);
  const [iterations, setIterations] = useState(200);
  const [activeTask, setActiveTask] = useState(null);
  const [history, setHistory] = useState([]);
  
  // Статуси інтерфейсу
  const [errorMsg, setErrorMsg] = useState('');
  const [clientErrors, setClientErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const pollingRef = useRef(null);

  // Відловлювання простроченого токена
  useEffect(() => {
    const handleExpired = () => {
      setToken('');
      setErrorMsg('Сесія закінчилась. Будь ласка, авторизуйтесь знову.');
    };
    window.addEventListener('auth-expired', handleExpired);
    return () => window.removeEventListener('auth-expired', handleExpired);
  }, []);

  // Завантаження історії після успішного входу
  useEffect(() => {
    if (token) {
      fetchHistory();
    }
  }, [token]);

  // Опитування стану активної задачі кожну секунду
  useEffect(() => {
    if (activeTask && ['QUEUED', 'RUNNING'].includes(activeTask.status)) {
      pollingRef.current = setInterval(async () => {
        try {
          const res = await api.get(`/tasks/${activeTask.id}`);
          setActiveTask(res.data);
          if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(res.data.status)) {
            clearInterval(pollingRef.current);
            fetchHistory();
          }
        } catch (err) {
          clearInterval(pollingRef.current);
        }
      }, 1000);
    }
    return () => clearInterval(pollingRef.current);
  }, [activeTask]);

  const fetchHistory = async () => {
    try {
      const res = await api.get('/tasks');
      setHistory(res.data);
    } catch (err) {
      console.error('Помилка отримання історії', err);
    }
  };

  // Валідація на клієнті (Критерій 1)
  const validateForm = () => {
    const errors = {};
    const size = Number(matrixSize);
    const iter = Number(iterations);

    if (isNaN(size) || size < 10 || size > 3000) {
      errors.matrixSize = 'Розмірність N повинна бути від 10 до 3000';
    }
    if (isNaN(iter) || iter < 10 || iter > 5000) {
      errors.iterations = 'Кількість ітерацій повинна бути від 10 до 5000';
    }

    setClientErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      if (authMode === 'register') {
        await api.post('/auth/register', { email, password });
        setAuthMode('login');
        alert('Обліковий запис створено. Тепер увійдіть.');
      } else {
        const formData = new FormData();
        formData.append('username', email);
        formData.append('password', password);
        const res = await api.post('/auth/login', formData);
        localStorage.setItem('access_token', res.data.access_token);
        setToken(res.data.access_token);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || 'Помилка авторизації');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('access_token');
    setToken('');
    setActiveTask(null);
    setHistory([]);
  };

  const handleCreateTask = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!validateForm()) {
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post('/tasks', {
        matrix_size: Number(matrixSize),
        max_iterations: Number(iterations),
        precision: 0.0001
      });

      setActiveTask({
        id: res.data.task_id,
        status: res.data.status,
        matrix_size: Number(matrixSize),
        max_iterations: Number(iterations),
        progress: 0,
        current_iteration: 0,
        handled_by_node: res.data.node
      });
      fetchHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || 'Помилка створення задачі');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelTask = async (taskId) => {
    setCancelling(true);
    try {
      await api.post(`/tasks/${taskId}/cancel`);
      // Оптимістичне оновлення інтерфейсу
      if (activeTask && activeTask.id === taskId) {
        setActiveTask((prev) => ({ ...prev, status: 'CANCELLED' }));
      }
      fetchHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || 'Не вдалося скасувати задачу');
    } finally {
      setCancelling(false);
    }
  };

  // Екран входу / реєстрації
  if (!token) {
    return (
      <div className="auth-wrapper">
        <div className="card auth-card">
          <h2>{authMode === 'login' ? 'Вхід у систему' : 'Реєстрація'}</h2>
          <p className="subtitle">Обчислювальний кластер розв'язання СЛАР</p>

          {errorMsg && <div className="alert alert-danger">{errorMsg}</div>}

          <form onSubmit={handleAuth}>
            <div className="form-group">
              <label>Електронна пошта:</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@lnu.edu.ua"
                required
              />
            </div>
            <div className="form-group">
              <label>Пароль:</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-block">
              {authMode === 'login' ? 'Авторизуватися' : 'Створити профіль'}
            </button>
          </form>

          <div className="auth-toggle">
            {authMode === 'login' ? (
              <span>Немає акаунту? <button onClick={() => setAuthMode('register')}>Зареєструватися</button></span>
            ) : (
              <span>Вже маєте акаунт? <button onClick={() => setAuthMode('login')}>Увійти</button></span>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Головна панель користувача
  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Розподілені обчислення СЛАР</h1>
          <p className="subtitle">Метод Якобі з балансуванням навантаження на Nginx</p>
        </div>
        <div className="user-nav">
          <span className="badge badge-node">Сервер підключено</span>
          <button onClick={handleLogout} className="btn btn-outline">Вийти</button>
        </div>
      </header>

      {errorMsg && <div className="alert alert-danger">{errorMsg}</div>}

      <div className="grid">
        {/* Форма конфігурації нової задачі */}
        <div className="card">
          <h3>Параметри обчислення</h3>
          <p className="description">Введіть розмірність системи рівнянь та ліміт ітерацій.</p>

          <form onSubmit={handleCreateTask}>
            <div className="form-group">
              <label>Розмірність матриці N (10 – 3000):</label>
              <input
                type="number"
                value={matrixSize}
                onChange={(e) => setMatrixSize(e.target.value)}
                className={clientErrors.matrixSize ? 'input-error' : ''}
              />
              {clientErrors.matrixSize && (
                <span className="error-text">{clientErrors.matrixSize}</span>
              )}
            </div>

            <div className="form-group">
              <label>Максимум ітерацій (10 – 5000):</label>
              <input
                type="number"
                value={iterations}
                onChange={(e) => setIterations(e.target.value)}
                className={clientErrors.iterations ? 'input-error' : ''}
              />
              {clientErrors.iterations && (
                <span className="error-text">{clientErrors.iterations}</span>
              )}
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Ініціалізація...' : 'Запустити задачу'}
            </button>
          </form>
        </div>

        {/* Монітор поточної активної задачі */}
        <div className="card">
          <h3>Поточний стан процесу</h3>
          {activeTask ? (
            <div className="active-task-box">
              <div className="task-header">
                <div>
                  <strong>ID: </strong>
                  <code>{activeTask.id}</code>
                </div>
                <span className={`status-pill status-${activeTask.status.toLowerCase()}`}>
                  {activeTask.status}
                </span>
              </div>

              <div className="metric-row">
                <span>Обробляє вузол кластера:</span>
                <span className="node-tag">{activeTask.handled_by_node || 'least_conn'}</span>
              </div>
              <div className="metric-row">
                <span>Ітерація:</span>
                <span>{activeTask.current_iteration || 0} / {activeTask.max_iterations || iterations}</span>
              </div>

              {/* Прогрес-бар */}
              <div className="progress-container">
                <div
                  className={`progress-bar ${activeTask.status === 'CANCELLED' ? 'progress-cancelled' : ''}`}
                  style={{ width: `${activeTask.progress || 0}%` }}
                />
              </div>
              <div className="progress-label">{activeTask.progress || 0}% виконано</div>

              {/* Кнопка скасування (Критерій 3) */}
              {['QUEUED', 'RUNNING'].includes(activeTask.status) && (
                <button
                  onClick={() => handleCancelTask(activeTask.id)}
                  className="btn btn-danger"
                  disabled={cancelling}
                >
                  {cancelling ? 'Переривання...' : 'Скасувати виконання'}
                </button>
              )}
            </div>
          ) : (
            <div className="empty-state">
              Немає активної задачі. Надішліть новий запит з форми ліворуч.
            </div>
          )}
        </div>
      </div>

      {/* Таблиця історії */}
      <div className="card table-card">
        <h3>Історія задач користувача</h3>
        <table className="table">
          <thead>
            <tr>
              <th>ID Задачі</th>
              <th>Розмір N</th>
              <th>Статус</th>
              <th>Прогрес</th>
              <th>Дата створення</th>
              <th>Дія</th>
            </tr>
          </thead>
          <tbody>
            {history.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ textAlign: 'center', padding: '20px' }}>
                  Історія порожня
                </td>
              </tr>
            ) : (
              history.map((t) => (
                <tr key={t.id}>
                  <td><code>{t.id.substring(0, 8)}...</code></td>
                  <td>{t.matrix_size}</td>
                  <td>
                    <span className={`status-pill status-${t.status.toLowerCase()}`}>
                      {t.status}
                    </span>
                  </td>
                  <td>{t.progress}%</td>
                  <td>{new Date(t.created_at).toLocaleTimeString('uk-UA')}</td>
                  <td>
                    {['QUEUED', 'RUNNING'].includes(t.status) && (
                      <button
                        onClick={() => handleCancelTask(t.id)}
                        className="btn btn-small btn-danger"
                      >
                        Зупинити
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}