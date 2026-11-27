import json
import os
from contextlib import asynccontextmanager
from typing import List

import uvicorn
from fastapi import BackgroundTasks, Depends, FastAPI, Form, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from auth import (
    authenticate_user,
    create_access_token,
    create_user,
    get_current_user,
    get_password_hash,
    get_user_by_username,
)
from database import Base, SessionLocal, engine, get_db
from models import Task, User
from schemas import Message, TaskCreate, TaskOut, Token, UserCreate, UserOut
from task import process_task
from validators import validate_task_complexity


def init_default_user():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        existing_user = get_user_by_username(db, "admin")
        if not existing_user:
            admin_in = UserCreate(
                username="admin",
                password="Admin2026!",
                captcha_a=1,
                captcha_b=1,
                captcha_answer=2,
            )
            create_user(
                db=db,
                user=admin_in,
                hashed_password=get_password_hash("Admin2026!"),
            )
    except IntegrityError:
        db.rollback()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_default_user()
    yield


app = FastAPI(lifespan=lifespan)

SERVER_PORT = int(os.getenv("SERVER_PORT", "8000"))
CONTAINER_NAME = os.getenv("CONTAINER_NAME", f"backend-{SERVER_PORT}")
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost,http://localhost:5173"
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAX_TASKS_PER_USER = 500
MAX_EQUATIONS = 7
MAX_VARIABLES = 5
CAPTCHA_ERROR = "Невірна відповідь на перевірку від ботів (каптчу)"


def _validate_captcha(captcha_a: int, captcha_b: int, captcha_answer: int) -> None:
    if not (
        1 <= captcha_a <= 20
        and 1 <= captcha_b <= 20
        and captcha_a + captcha_b == captcha_answer
    ):
        raise HTTPException(status_code=400, detail=CAPTCHA_ERROR)


@app.exception_handler(RequestValidationError)
async def task_validation_error(request: Request, exc: RequestValidationError):
    if request.method == "POST" and request.url.path == "/tasks":
        return JSONResponse(
            status_code=400,
            content={"detail": "Некоректний формат запиту задачі"},
        )
    return JSONResponse(
        status_code=422,
        content=jsonable_encoder({"detail": exc.errors()}),
    )


@app.post("/register", response_model=UserOut)
def register(user: UserCreate, db: Session = Depends(get_db)):
    _validate_captcha(user.captcha_a, user.captcha_b, user.captcha_answer)
    if get_user_by_username(db, user.username):
        raise HTTPException(status_code=400, detail="Користувач уже існує")
    hashed_password = get_password_hash(user.password)
    try:
        return create_user(db=db, user=user, hashed_password=hashed_password)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Користувач уже існує")


@app.post("/token", response_model=Token)
def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    captcha_a: int = Form(...),
    captcha_b: int = Form(...),
    captcha_answer: int = Form(...),
    db: Session = Depends(get_db),
):
    _validate_captcha(captcha_a, captcha_b, captcha_answer)
    user = authenticate_user(db, form_data.username, form_data.password)
    if not user:
        raise HTTPException(status_code=400, detail="Невірне ім’я або пароль")
    access_token = create_access_token(data={"sub": user.username})
    return Token(access_token=access_token, token_type="bearer")


@app.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return current_user


def _get_task_for_owner(db: Session, task_id: int, owner_id: int) -> Task:
    task = db.query(Task).filter(Task.id == task_id, Task.owner_id == owner_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Задача не знайдена")
    return task


def _get_tasks_by_owner(db: Session, owner_id: int) -> List[Task]:
    return (
        db.query(Task)
        .filter(Task.owner_id == owner_id)
        .order_by(Task.created_at.desc(), Task.id.desc())
        .all()
    )


def _create_db_task(db: Session, task_in: TaskCreate, owner_id: int) -> Task:
    db_task = Task(
        owner_id=owner_id,
        equations=json.dumps(task_in.equations, ensure_ascii=False),
        status="queued",
        progress=0.0,
    )
    db.add(db_task)
    db.commit()
    db.refresh(db_task)
    return db_task


@app.post("/tasks", response_model=TaskOut)
def create_task(
    task_in: TaskCreate,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    validate_task_complexity(
        task_in.equations,
        max_equations=MAX_EQUATIONS,
        max_variables=MAX_VARIABLES,
    )
    task_count = db.query(Task).filter(Task.owner_id == current_user.id).count()
    if task_count >= MAX_TASKS_PER_USER:
        raise HTTPException(status_code=400, detail="Досягнуто максимум задач")

    new_task = _create_db_task(db=db, task_in=task_in, owner_id=current_user.id)
    background_tasks.add_task(process_task, new_task.id, SERVER_PORT)
    return new_task


@app.get("/tasks", response_model=List[TaskOut])
def list_tasks(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _get_tasks_by_owner(db, owner_id=current_user.id)


@app.get("/tasks/{task_id}", response_model=TaskOut)
def get_task(
    task_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _get_task_for_owner(db, task_id=task_id, owner_id=current_user.id)


@app.post("/tasks/{task_id}/cancel", response_model=Message)
def cancel_task(
    task_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task = _get_task_for_owner(db, task_id=task_id, owner_id=current_user.id)
    if task.status in {"completed", "failed", "cancelled"}:
        raise HTTPException(status_code=400, detail="Неможливо скасувати завершену задачу")
    task.status = "cancelled"
    task.server_canceled = str(SERVER_PORT)
    db.commit()
    return Message(
        detail=(
            f"Задачу скасовано сервером {SERVER_PORT} "
            f"(виконував сервер {task.server_running or 'невідомо'})"
        )
    )


@app.get("/")
def root():
    return {"backend": CONTAINER_NAME, "server_port": SERVER_PORT}


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=SERVER_PORT, reload=True)