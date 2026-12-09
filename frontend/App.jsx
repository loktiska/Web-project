import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./index.css";

const API = "/api";
const TOKEN_KEY = "access_token";

const createCaptcha = () => ({
  a: Math.floor(Math.random() * 9) + 1,
  b: Math.floor(Math.random() * 9) + 1,
});

const getToken = () => localStorage.getItem(TOKEN_KEY) || "";
const setToken = (token) => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

async function http(path, opts = {}) {
  const { auth = true, headers: customHeaders, body, ...rest } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  const headers = { ...customHeaders };
  if (typeof body === "string" && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(API + path, {
      ...rest,
      headers,
      body,
      signal: controller.signal,
    });

    if (!res.ok) {
      let msg = `Помилка сервера (${res.status})`;
      try {
        const data = await res.json();
        if (typeof data?.detail === "string" && data.detail.trim()) {
          msg = data.detail;
        } else if (Array.isArray(data?.detail) && data.detail.length > 0) {
          msg = data.detail.map((item) => item.msg || String(item)).join("; ");
        }
      } catch {
      }
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }

    return res.status === 204 ? null : res.json();
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Сервер не відповідає (перевищено час очікування 10 с).");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const api = {
  me: () => http("/me"),
  info: () => http("/", { auth: false }),
  login: async (username, password, captcha) => {
    const form = new URLSearchParams();
    form.append("username", username);
    form.append("password", password);
    form.append("captcha_a", captcha.a);
    form.append("captcha_b", captcha.b);
    form.append("captcha_answer", captcha.answer);

    const tokenData = await http("/token", {
      method: "POST",
      auth: false,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    setToken(tokenData.access_token);
    return http("/me");
  },
  register: async (username, password, captcha) => {
    await http("/register", {
      method: "POST",
      auth: false,
      body: JSON.stringify({
        username,
        password,
        captcha_a: captcha.a,
        captcha_b: captcha.b,
        captcha_answer: captcha.answer,
      }),
    });
    return api.login(username, password, captcha);
  },
  tasks: () => http("/tasks"),
  submit: (equations) =>
    http("/tasks", {
      method: "POST",
      body: JSON.stringify({ equations }),
    }),
  cancel: (id) => http(`/tasks/${id}/cancel`, { method: "POST" }),
};

const MAX_EQ = 7;
const STATUS = {
  queued: "У черзі",
  running: "Виконується",
  completed: "Завершено",
  failed: "Помилка",
  cancelled: "Скасовано",
};
const ACTIVE = ["queued", "running"];
const PRESETS = [
  { label: "2 × 2", text: "4x + y = 9\nx + 3y = 7" },
  { label: "3 × 3", text: "10x + y + z = 12\nx + 10y + z = 12\nx + y + 10z = 12" },
  {
    label: "4 × 4",
    text: "10x + y + z + w = 13\nx + 10y + z + w = 13\nx + y + 10z + w = 13\nx + y + z + 10w = 13",
  },
];

const normalize = (raw) =>
  raw
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/[−–—]/g, "-")
        .replace(/(\d),(\d)/g, "$1.$2")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);

const fmt = (v) =>
  typeof v === "number"
    ? v.toFixed(2)
    : Number.isFinite(+v)
      ? (+v).toFixed(2)
      : String(v);

const pct = (p) => Math.round(Math.min(1, Math.max(0, p || 0)) * 100);
const userName = (u) => (typeof u === "string" ? u : u?.username || u?.name || "");

function parseEquations(eq) {
  if (Array.isArray(eq)) return eq;
  if (typeof eq === "string") {
    try {
      const parsed = JSON.parse(eq);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [eq];
    }
  }
  return [];
}

function parseSolution(task) {
  if (!task) return null;
  const raw = task.solution ?? task.result ?? null;
  if (!raw) return null;

  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function nodeTagOf(task) {
  if (!task) return null;
  if (task.backend) return task.backend;
  if (task.server_running) return `backend-${task.server_running}`;
  return null;
}

function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async (text) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, []);
  return [copied, copy];
}

function Badge({ status }) {
  return (
    <span className={`badge ${status}`}>
      <span className="dot" aria-hidden="true" />
      {STATUS[status] || status}
    </span>
  );
}

function Auth({ onAuth, initialMode, onClose }) {
  const [mode, setMode] = useState(initialMode);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [captcha, setCaptcha] = useState(createCaptcha);
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const userRef = useRef(null);

  useEffect(() => userRef.current?.focus(), []);
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const isLogin = mode === "login";
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const captchaSubmission = { ...captcha, answer: Number(captchaAnswer) };
    try {
      const u = isLogin
        ? await api.login(username.trim(), password, captchaSubmission)
        : await api.register(username.trim(), password, captchaSubmission);
      onAuth(u ?? { username: username.trim() });
    } catch (err) {
      setToken("");
      setError(err.message);
      setCaptcha(createCaptcha());
      setCaptchaAnswer("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="auth-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="auth-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
      >
        <button className="auth-close" type="button" onClick={onClose} aria-label="Закрити">
          ×
        </button>
        <div className="auth-tabs" role="tablist" aria-label="Авторизація">
          <button
            type="button"
            role="tab"
            aria-selected={isLogin}
            className={isLogin ? "active" : ""}
            onClick={() => {
              setMode("login");
              setError("");
              setCaptcha(createCaptcha());
              setCaptchaAnswer("");
            }}
          >
            Вхід
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isLogin}
            className={!isLogin ? "active" : ""}
            onClick={() => {
              setMode("register");
              setError("");
              setCaptcha(createCaptcha());
              setCaptchaAnswer("");
            }}
          >
            Реєстрація
          </button>
        </div>
        <h2 id="auth-title">{isLogin ? "Вхід до облікового запису" : "Створення облікового запису"}</h2>
        <p className="auth-sub">
          {isLogin
            ? "Увійдіть, щоб розв’язати систему."
            : "Створіть обліковий запис за хвилину."}
        </p>
        <form className="stack" onSubmit={submit}>
          <div className="field">
            <label htmlFor="u">Ім’я користувача</label>
            <input
              id="u"
              ref={userRef}
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="p">Пароль</label>
            <div className="password-field">
              <input
                id="p"
                type={showPassword ? "text" : "password"}
                autoComplete={isLogin ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={showPassword ? "Приховати пароль" : "Показати пароль"}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? "Приховати" : "Показати"}
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="captcha">
              Перевірка: скільки буде {captcha.a} + {captcha.b}?
            </label>
            <input
              id="captcha"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={captchaAnswer}
              onChange={(e) =>
                setCaptchaAnswer(
                  e.target.value.replace(/[^0-9-]/g, "").replace(/(?!^)-/g, ""),
                )
              }
              required
            />
          </div>
          {error && (
            <div className="error-box" role="alert">
              <WarningIcon />
              {error}
            </div>
          )}
          <button
            className="btn btn-primary"
            disabled={busy || !username.trim() || !password || !captchaAnswer}
          >
            {busy && <span className="spinner" />}
            {isLogin ? "Увійти" : "Створити обліковий запис"}
          </button>
        </form>
      </section>
    </div>
  );
}

function LandingPage({ onOpenAuth }) {
  return (
    <main className="landing">
      <header className="landing-header">
        <div className="landing-container landing-nav">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M8 5H5v14h3M16 5h3v14h-3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                <circle cx="10.5" cy="8" r="1" fill="currentColor" />
                <circle cx="13.5" cy="8" r="1" fill="currentColor" />
                <circle cx="10.5" cy="12" r="1" fill="currentColor" />
                <circle cx="13.5" cy="12" r="1" fill="currentColor" />
                <circle cx="10.5" cy="16" r="1" fill="currentColor" />
                <circle cx="13.5" cy="16" r="1" fill="currentColor" />
              </svg>
            </span>
            <span>Якобі.СЛАР</span>
          </div>
          <div className="landing-nav-actions">
            <button className="nav-login" onClick={() => onOpenAuth("login")}>Увійти</button>
            <button className="nav-register" onClick={() => onOpenAuth("register")}>Зареєструватися</button>
          </div>
        </div>
      </header>
      <section className="landing-container hero">
        <div className="hero-copy">
          <h1>Розв'язування систем лінійних рівнянь методом Якобі</h1>
          <p>
            Асинхронні обчислення у розподіленому кластері з відстеженням прогресу в реальному часі та керуванням чергою задач.
          </p>
          <div className="hero-actions">
            <button className="hero-login" onClick={() => onOpenAuth("login")}>Увійти</button>
            <button className="hero-register" onClick={() => onOpenAuth("register")}>Зареєструватися</button>
          </div>
        </div>
        <svg className="math-watermark" viewBox="0 0 440 420" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M274 134h-13v130h13M352 134h13v130h-13" />
          </g>
          <g fill="currentColor">
            <circle cx="294" cy="166" r="5" /><circle cx="313" cy="166" r="5" /><circle cx="332" cy="166" r="5" />
            <circle cx="294" cy="199" r="5" /><circle cx="313" cy="199" r="5" /><circle cx="332" cy="199" r="5" />
            <circle cx="294" cy="232" r="5" /><circle cx="313" cy="232" r="5" /><circle cx="332" cy="232" r="5" />
          </g>
          <text x="30" y="106" fill="currentColor" fontSize="76" fontFamily="Georgia, serif">Σ</text>
          <text x="323" y="91" fill="currentColor" fontSize="70" fontFamily="Georgia, serif">π</text>
          <text x="28" y="215" fill="currentColor" fontSize="40" fontFamily="Georgia, serif" fontStyle="italic">Ax = b</text>
          <text x="180" y="360" fill="currentColor" fontSize="72" fontFamily="Georgia, serif" fontStyle="italic">ε</text>
        </svg>
      </section>
    </main>
  );
}

function WarningIcon() {
  return (
    <svg
      className="error-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.3 3.9 2.6 17.2a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function Dashboard({ user, onLogout }) {
  const [text, setText] = useState("");
  const [tasks, setTasks] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [clusterNode, setClusterNode] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [copied, copy] = useCopy();
  const areaRef = useRef(null);

  useEffect(() => areaRef.current?.focus(), []);

  useEffect(() => {
    api
      .info()
      .then((data) => {
        if (data?.backend) {
          setClusterNode(
            data.server_port ? `${data.backend} · :${data.server_port}` : data.backend
          );
        }
      })
      .catch(() => {});
  }, []);

  const lines = useMemo(() => normalize(text), [text]);
  const tooMany = lines.length > MAX_EQ;
  const canSubmit = lines.length > 0 && !tooMany && !submitting;

  const refresh = useCallback(async () => {
    try {
      const list = await api.tasks();
      setTasks((prev) => {
        const optimistic = prev.filter(
          (t) => t.optimistic && !list.some((x) => x.id === t.id)
        );
        return [...optimistic, ...list];
      });
    } catch (err) {
      if (err.status === 401) {
        onLogout();
      }
    }
  }, [onLogout]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const hasActive = tasks.some((t) => ACTIVE.includes(t.status));
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(refresh, 350);
    return () => clearInterval(id);
  }, [hasActive, refresh]);

  const sorted = useMemo(
    () =>
      [...tasks].sort((a, b) =>
        String(b.created_at ?? b.id).localeCompare(
          String(a.created_at ?? a.id),
          undefined,
          { numeric: true }
        )
      ),
    [tasks]
  );

  const current = tasks.find((t) => t.id === activeId) || sorted[0] || null;
  const currentNode = nodeTagOf(current);
  const topbarNode = currentNode || clusterNode;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError("");
    const tempId = `tmp-${Date.now()}`;
    setTasks((p) => [
      {
        id: tempId,
        status: "queued",
        progress: 0,
        equations: lines,
        optimistic: true,
        created_at: new Date().toISOString(),
      },
      ...p,
    ]);
    setActiveId(tempId);
    try {
      const created = await api.submit(lines);
      setTasks((p) =>
        p.map((t) =>
          t.id === tempId
            ? { ...created, equations: created.equations ?? lines }
            : t
        )
      );
      setActiveId(created.id);
      refresh();
    } catch (err) {
      setTasks((p) => p.filter((t) => t.id !== tempId));
      if (err.status === 401) {
        onLogout();
        return;
      }
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async (task) => {
    setTasks((p) =>
      p.map((t) => (t.id === task.id ? { ...t, status: "cancelled" } : t))
    );
    try {
      await api.cancel(task.id);
      refresh();
    } catch (err) {
      setError(err.message);
      refresh();
    }
  };

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  const sol = current && current.status === "completed" ? parseSolution(current) : null;
  const solEntries = sol ? Object.entries(sol) : [];
  const copyText = solEntries.map(([k, v]) => `${k} = ${fmt(v)}`).join("\n");
  const currentEquations = current ? parseEquations(current.equations) : [];

  return (
    <div className="dashboard-shell">
      <header className="topbar">
        <div className="dashboard-brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M8 5H5v14h3M16 5h3v14h-3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="10.5" cy="8" r="1" fill="currentColor" />
              <circle cx="13.5" cy="8" r="1" fill="currentColor" />
              <circle cx="10.5" cy="12" r="1" fill="currentColor" />
              <circle cx="13.5" cy="12" r="1" fill="currentColor" />
              <circle cx="10.5" cy="16" r="1" fill="currentColor" />
              <circle cx="13.5" cy="16" r="1" fill="currentColor" />
            </svg>
          </span>
          <strong className="dashboard-brand-copy">Якобі.СЛАР</strong>
        </div>
        <div className="topbar-right">
          {topbarNode && (
            <span className="node-tag" title="Вузол кластера">
              {topbarNode}
            </span>
          )}
          <span className="user">{userName(user)}</span>
          <button className="btn btn-secondary btn-small" onClick={onLogout}>
            Вийти
          </button>
        </div>
      </header>

      <main className="app">
      <div className="workspace">
        <section className="card" aria-labelledby="in-h">
          <h2 id="in-h">Система рівнянь</h2>
          <div className="stack">
            <div className="chips">
              <span className="chips-label">Приклади:</span>
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="chip"
                  onClick={() => {
                    setText(p.text);
                    areaRef.current?.focus();
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="field">
              <label htmlFor="eq">По одному рівнянню в рядку</label>
              <textarea
                id="eq"
                ref={areaRef}
                value={text}
                spellCheck={false}
                placeholder={"4x + y = 9\nx + 3y = 7"}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onKeyDown}
                aria-describedby="eq-hint"
              />
              <div className="editor-meta" id="eq-hint">
                <span className="hint">
                  До {MAX_EQ} рівнянь і 5 змінних. Приймаємо 2,5 і 2.5.
                </span>
                <span
                  className={`counter ${tooMany ? "over" : ""}`}
                  aria-live="polite"
                >
                  {lines.length} / {MAX_EQ} рівнянь
                </span>
              </div>
            </div>
            {error && (
              <div className="error-box" role="alert">
                <WarningIcon />
                {error}
              </div>
            )}
            <button
              className="btn btn-primary"
              onClick={submit}
              disabled={!canSubmit}
            >
              {submitting && <span className="spinner" />}
              Запустити задачу
              <span className="kbd">Ctrl + Enter</span>
            </button>
          </div>
        </section>

        <section className="card" aria-labelledby="out-h" aria-live="polite">
          <h2 id="out-h">Виконання і результат</h2>
          {!current ? (
            <div className="empty">
              Запустіть задачу — тут з’явиться прогрес і корені системи.
            </div>
          ) : (
            <div className="status-block">
              <div className="status-head">
                <Badge status={current.status} />
                {currentNode && <span className="node-tag">{currentNode}</span>}
              </div>

              {currentEquations.length > 0 && (
                <p className="hint mono">{currentEquations.join("; ")}</p>
              )}

              <div className="progress-row">
                <div
                  className={`progress ${current.status}`}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={
                    current.status === "completed" ? 100 : pct(current.progress)
                  }
                >
                  <span
                    style={{
                      width: `${
                        current.status === "completed"
                          ? 100
                          : pct(current.progress)
                      }%`,
                    }}
                  />
                </div>
                <span className="percent">
                  {current.status === "completed" ? 100 : pct(current.progress)}%
                </span>
                {ACTIVE.includes(current.status) && (
                  <button
                    className="btn btn-secondary btn-small"
                    onClick={() => cancel(current)}
                  >
                    Скасувати задачу
                  </button>
                )}
              </div>

              {current.status === "failed" && (
                <div className="error-box">
                  <WarningIcon />
                  {current.error ||
                    current.result ||
                    "Метод Якобі не збігся. Перевірте діагональну перевагу матриці."}
                </div>
              )}

              {current.status === "cancelled" && (
                <div className="empty">
                  {current.result || "Задачу скасовано."}
                </div>
              )}

              {current.status === "completed" && solEntries.length > 0 && (
                <>
                  <div className="result-head">
                    <h3>Розв’язок</h3>
                    <button
                      className="btn btn-secondary btn-small"
                      onClick={() => copy(copyText)}
                    >
                      {copied ? "Скопійовано!" : "Копіювати відповідь"}
                    </button>
                  </div>
                  <div className="tiles">
                    {solEntries.map(([k, v]) => (
                      <div className="tile" key={k}>
                        <span className="name">{k} =</span> {fmt(v)}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {current.status === "completed" &&
                solEntries.length === 0 &&
                current.result && (
                  <div className="empty mono">{String(current.result)}</div>
                )}
            </div>
          )}
        </section>
      </div>

      <section className="card" aria-labelledby="hist-h">
        <h2 id="hist-h">Історія задач</h2>
        {sorted.length === 0 ? (
          <div className="empty">Історія порожня.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>№</th>
                  <th>Рівняння</th>
                  <th>Статус</th>
                  <th className="history-progress">Прогрес</th>
                  <th>Вузол</th>
                  <th>Розв’язок</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((t, index) => {
                  const s = t.status === "completed" ? parseSolution(t) : null;
                  const eqList = parseEquations(t.equations);
                  const tNode = nodeTagOf(t);
                  return (
                    <tr
                      key={t.id}
                      className={t.id === current?.id ? "selected" : ""}
                      onClick={() => setActiveId(t.id)}
                      tabIndex={0}
                      onKeyDown={(e) => e.key === "Enter" && setActiveId(t.id)}
                    >
                      <td className="mono">
                        {String(t.id).startsWith("tmp-")
                          ? "…"
                          : sorted.length - index}
                      </td>
                      <td className="mono">{eqList.join("; ") || "—"}</td>
                      <td>
                        <Badge status={t.status} />
                      </td>
                      <td className="mono history-progress">
                        {t.status === "completed" ? 100 : pct(t.progress)}%
                      </td>
                      <td>
                        {tNode ? (
                          <span className="node-tag">{tNode}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="sol-cell">
                        {s
                          ? Object.entries(s)
                              .map(([k, v]) => `${k} = ${fmt(v)}`)
                              .join(", ")
                          : t.status === "failed" && t.result
                            ? String(t.result)
                            : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </main>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [authMode, setAuthMode] = useState(null);

  useEffect(() => {
    if (!getToken()) {
      setReady(true);
      return;
    }
    api
      .me()
      .then(setUser)
      .catch(() => {
        setToken("");
        setUser(null);
      })
      .finally(() => setReady(true));
  }, []);

  const handleLogout = useCallback(() => {
    setToken("");
    setUser(null);
  }, []);
  const closeAuth = useCallback(() => setAuthMode(null), []);

  if (!ready) return null;
  if (!user) {
    return (
      <>
        <LandingPage onOpenAuth={setAuthMode} />
        {authMode && (
          <Auth
            key={authMode}
            initialMode={authMode}
            onAuth={setUser}
            onClose={closeAuth}
          />
        )}
      </>
    );
  }
  return <Dashboard user={user} onLogout={handleLogout} />;
}