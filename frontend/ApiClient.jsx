const API_BASE = "/api";

function getStoredToken() {
  return (
    localStorage.getItem("access_token") ||
    localStorage.getItem("token") ||
    ""
  );
}

async function extractErrorMessage(response, fallbackMessage) {
  try {
    const data = await response.json();
    if (typeof data?.detail === "string" && data.detail.trim()) {
      return data.detail;
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      return data.detail.map((item) => item.msg || String(item)).join("; ");
    }
  } catch {
    // Відповідь не у форматі JSON (наприклад, 502 Bad Gateway від Traefik)
  }
  return `${fallbackMessage} (HTTP ${response.status})`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Сервер не відповідає (перевищено час очікування 10 с).");
    }
    throw new Error("Немає з’єднання з сервером. Перевірте роботу Docker.");
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(extraHeaders = {}) {
  const token = getStoredToken();
  return {
    ...extraHeaders,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function login(username, password) {
  const body = new URLSearchParams();
  body.append("username", username);
  body.append("password", password);

  const response = await fetchWithTimeout(`${API_BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    const message = await extractErrorMessage(response, "Помилка входу");
    throw new Error(message);
  }
  return { data: await response.json() };
}

export async function register(username, password) {
  const response = await fetchWithTimeout(`${API_BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });

  if (!response.ok) {
    const message = await extractErrorMessage(response, "Помилка реєстрації");
    throw new Error(message);
  }
  return { data: await response.json() };
}

export async function getMe() {
  const response = await fetchWithTimeout(`${API_BASE}/me`, {
    method: "GET",
    headers: authHeaders(),
  });

  if (!response.ok) {
    const message = await extractErrorMessage(
      response,
      "Не вдалося перевірити авторизацію"
    );
    throw new Error(message);
  }
  return { data: await response.json() };
}

export async function getTasks() {
  const response = await fetchWithTimeout(`${API_BASE}/tasks`, {
    method: "GET",
    headers: authHeaders(),
  });

  if (!response.ok) {
    const message = await extractErrorMessage(
      response,
      "Не вдалося завантажити задачі"
    );
    throw new Error(message);
  }
  return { data: await response.json() };
}

export async function createTask(equations) {
  const payload = Array.isArray(equations) ? { equations } : equations;
  const response = await fetchWithTimeout(`${API_BASE}/tasks`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const message = await extractErrorMessage(
      response,
      "Не вдалося створити задачу"
    );
    throw new Error(message);
  }
  return { data: await response.json() };
}

export async function cancelTask(taskId) {
  const response = await fetchWithTimeout(
    `${API_BASE}/tasks/${taskId}/cancel`,
    {
      method: "POST",
      headers: authHeaders(),
    }
  );

  if (!response.ok) {
    const message = await extractErrorMessage(
      response,
      "Не вдалося скасувати задачу"
    );
    throw new Error(message);
  }
  return { data: await response.json() };
}