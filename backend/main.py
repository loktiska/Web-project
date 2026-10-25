import os         
import json       
from typing import List       
from fastapi import FastAPI, Depends, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session
from database import Base, get_db, engine
from models import User, Task
from schemas import UserCreate, UserOut, TaskCreate, TaskOut, Token, Message
from auth import get_password_hash, authenticate_user, create_access_token, get_current_user, get_user_by_username, create_user
from task import process_task
from validators import validate_task_complexity
import uvicorn

Base.metadata.create_all(bind=engine, checkfirst=True)

app = FastAPI()

SERVER_PORT = int(os.getenv("SERVER_PORT", "8000"))
CONTAINER_NAME = os.getenv("CONTAINER_NAME", f"backend-{SERVER_PORT}")
CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")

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

@app.post("/register", response_model=UserOut)
def register(
    user: UserCreate,                  
    db: Session = Depends(get_db)      
):
    if get_user_by_username(db, user.username):
        raise HTTPException(status_code=400, detail="Користувач уже існує")
    hashed_password = get_password_hash(user.password)
    return create_user(db=db, user=user, hashed_password=hashed_password)

@app.post("/token", response_model=Token)
def login(
    form_data: OAuth2PasswordRequestForm = Depends(),  
    db: Session = Depends(get_db)                      
):
    user = authenticate_user(db, form_data.username, form_data.password)
    if not user:
        raise HTTPException(status_code=400, detail="Невірне ім’я aбo пароль")
    access_token = create_access_token(data={"sub": user.username})
    return Token(access_token=access_token, token_type="bearer")

@app.get("/me", response_model=UserOut)
def get_me(
    current_user: User = Depends(get_current_user)  
):
    return current_user

def _get_task_for_owner(db: Session, task_id: int, owner_id: int) -> Task:
    task = db.query(Task).filter(Task.id == task_id, Task.owner_id == owner_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Задача не знайдена")
    return task

def _get_tasks_by_owner(db: Session, owner_id: int) -> List[Task]:
    return db.query(Task).filter(Task.owner_id == owner_id).order_by(Task.created_at.desc(), Task.id.desc()).all()

def _get_task_count_by_owner(db: Session, owner_id: int) -> int:
    return db.query(Task).filter(Task.owner_id == owner_id).count()

def _create_db_task(db: Session, task_in: TaskCreate, owner_id: int) -> Task:
    db_task = Task(
        owner_id=owner_id,  
        equations=json.dumps(task_in.equations, ensure_ascii=False),  
        status="queued",    
        progress=0.0         
    )
    db.add(db_task)
    db.commit()
    db.refresh(db_task)
    return db_task

@app.post("/tasks", response_model=TaskOut)
def create_task(task_in: TaskCreate,
                background_tasks: BackgroundTasks,
                current_user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    total_count = _get_task_count_by_owner(db, owner_id=current_user.id)
    if total_count >= MAX_TASKS_PER_USER:
        raise HTTPException(status_code=400, detail="Досягнуто максимум задач")
    equations_list = task_in.equations
    validate_task_complexity(equations_list, max_equations=MAX_EQUATIONS, max_variables=MAX_VARIABLES)
    new_task = _create_db_task(db=db, task_in=task_in, owner_id=current_user.id)
    background_tasks.add_task(process_task, new_task.id, SERVER_PORT)
    return new_task

@app.post("/tasks/{task_id}/cancel", response_model=Message)
def cancel_task(
    task_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    task = _get_task_for_owner(db, task_id=task_id, owner_id=current_user.id)
    if task.status in ["completed", "failed", "cancelled"]:
        raise HTTPException(status_code=400, detail="Неможливо скасувати завершену задачу")
    task.status = "cancelled"
    task.server_canceled = str(SERVER_PORT)
    db.commit()
    return Message(
        detail=f"Задачу скасовано сервером {SERVER_PORT} (виконував сервер {task.server_running or 'невідомо'})"
    )

@app.get("/tasks", response_model=List[TaskOut])
def list_tasks(
    current_user: User = Depends(get_current_user),  
    db: Session = Depends(get_db)                   
):
    return _get_tasks_by_owner(db, owner_id=current_user.id)

@app.get("/tasks/{task_id}", response_model=TaskOut)
def get_task(
    task_id: int,                                    
    current_user: User = Depends(get_current_user),  
    db: Session = Depends(get_db)                   
):
    task = _get_task_for_owner(db, task_id=task_id, owner_id=current_user.id)
    return task

@app.get("/")
def root():
    return {"backend": CONTAINER_NAME, "server_port": SERVER_PORT}

if __name__ == "__main__":  
    uvicorn.run(
        "main:app",      
        host="0.0.0.0",  
        port=SERVER_PORT,
        reload=True       
    )
