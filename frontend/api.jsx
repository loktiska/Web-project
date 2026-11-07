import axios from 'axios';

const backendUrl = import.meta.env.VITE_BACKEND_URL || '/api';

const api = axios.create({ baseURL: backendUrl });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

async function request(endpoint, operation) {
  try {
    return await operation();
  } catch (error) {
    console.error(`API request failed (${endpoint}):`, error.message);
    throw error;
  }
}

export function login(username, password) {
  const formData = new URLSearchParams({ username, password });
  return request('/token', () => api.post('/token', formData));
}

export function register(username, password) {
  return request('/register', () => api.post('/register', { username, password }));
}

export function getMe() {
  return request('/me', () => api.get('/me'));
}

export function getTasks() {
  return request('/tasks', () => api.get('/tasks'));
}

export function createTask(equations) {
  return request('/tasks', () => api.post('/tasks', { equations }));
}

export function cancelTask(taskId) {
  return request(`/tasks/${taskId}/cancel`, () => api.post(`/tasks/${taskId}/cancel`));
}

export async function getServerPort() {
  try {
    const response = await api.get('/');
    return response.data;
  } catch (error) {
    console.error('Unable to fetch backend information:', error.message);
    return null;
  }
}

export default api;
