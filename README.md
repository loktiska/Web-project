# Equation Solver

Вебзастосунок для реєстрації користувачів, асинхронного розв’язання систем рівнянь і відстеження задач.

## Стек і структура

- **Frontend:** React 19, Vite, Axios.
- **Backend:** FastAPI, SQLAlchemy, PostgreSQL, SymPy.
- **Authentication:** OAuth2 password form і JWT bearer-токен.
- **Deployment:** Docker Compose запускає PostgreSQL, два екземпляри backend, Vite та Traefik.

## Запуск через Docker Compose

Перед запуском задайте пароль бази даних, URL підключення до тієї ж бази та випадковий секрет для підпису JWT. Значення беруться з середовища або з локального `.env` файла; не додавайте реальні секрети до Git.

```powershell
$env:POSTGRES_PASSWORD = "<database-password>"
$env:DATABASE_URL = "postgresql+psycopg2://postgres:<url-encoded-password>@db:5432/equations"
$env:SECRET_KEY = "<long-random-secret>"
docker compose up --build
```

Для `DATABASE_URL` спеціальні символи пароля мають бути URL-кодовані. Вебінтерфейс доступний на `http://localhost:5173`, а Traefik маршрутизує запити API через `http://localhost/api`. Обидва backend-екземпляри використовують спільну базу даних. PostgreSQL зберігає дані у named volume `postgres-data`.

## Локальний запуск без Docker

Backend очікує PostgreSQL. Якщо не задано `DATABASE_URL`, він підключається до локальної бази `equations` як користувач `postgres`; для іншої конфігурації задайте змінну середовища. Встановіть залежності з `backend/requirements.txt`, перейдіть до теки `backend` і запустіть:

```powershell
uvicorn main:app --reload
```

Для локального frontend встановіть пакети в `frontend` та запустіть `npm run dev`. За замовчуванням клієнт використовує `/api`; задайте `VITE_BACKEND_URL`, якщо backend доступний за іншою адресою.

`SECRET_KEY` має бути заданий у production. Локальний development fallback не призначений для production.
