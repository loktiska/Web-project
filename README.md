# Equation Solver

Вебзастосунок для реєстрації користувачів, розв’язання систем лінійних рівнянь і відстеження задач у розподіленому кластері.

## Архітектура

- **Traefik v3** — reverse proxy та балансувальник навантаження для HTTP і HTTPS.
- **Backend:** три stateless FastAPI-вузли `backend1`, `backend2` і `backend3`; запити розподіляються між ними порівну.
- **Frontend:** React SPA на Vite.
- **База даних:** PostgreSQL 16 зі спільною схемою для всіх вузлів.
- **Авторизація:** JWT; наявні кінцеві точки `/api/token`, `/api/register` і `/api/me`.

## Запуск через Docker Compose

Для локального запуску задайте параметри PostgreSQL і секрет JWT у PowerShell або збережіть їх у локальному `.env` файлі, який не слід додавати до Git:

```powershell
$env:POSTGRES_PASSWORD = "<database-password>"
$env:DATABASE_URL = "postgresql+psycopg2://postgres:<url-encoded-password>@db:5432/equations"
$env:SECRET_KEY = "<long-random-secret>"
```

Спершу згенеруйте self-signed TLS сертифікат для `localhost` і `127.0.0.1`, а потім зберіть та запустіть кластер:

```powershell
python generate_certs.py
docker compose up --build -d
```

Застосунок доступний за адресами [http://localhost](http://localhost) і [https://localhost](https://localhost). Для HTTPS браузер покаже попередження, оскільки сертифікат самопідписаний. Сертифікати зберігаються в `certs/` і не додаються до Git.

Для генерації потрібна бібліотека `cryptography` (`python -m pip install cryptography`). Якщо вона недоступна, скрипт виведе команду OpenSSL для створення сертифіката з потрібними SAN. Docker Compose використовує named volume `postgres-data` для збереження даних PostgreSQL.

Під час старту автоматично створюється адміністратор:

- **Логін:** `admin`
- **Пароль:** `Admin2026!`

## Локальний запуск без Docker

Backend потребує PostgreSQL. Встановіть залежності з `backend/requirements.txt`, налаштуйте `DATABASE_URL` і `SECRET_KEY`, перейдіть до теки `backend` та запустіть:

```powershell
uvicorn main:app --reload
```

Для frontend встановіть пакети в `frontend` та запустіть `npm run dev`. За замовчуванням клієнт використовує `/api`; задайте `VITE_BACKEND_URL`, якщо backend доступний за іншою адресою.

## Git Flow і версіонування

- `main` містить стабільні релізи; `dev` — інтеграційну гілку.
- Нову роботу виконуйте у `feature/<назва>` від `dev`, а виправлення релізу — у `hotfix/<назва>` від `main`. Гілки `release/<версія>` призначені для стабілізації перед релізом.
- Після перевірки зливайте feature-гілки в `dev`; релізи зливайте в `main` і назад у `dev`.
- Використовуйте Semantic Versioning `MAJOR.MINOR.PATCH` та теги з префіксом `v` (наприклад, `v1.2.0`).
