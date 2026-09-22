import os
import socket
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="Distributed Computing API")

NODE_ID = os.getenv("NODE_ID", socket.gethostname())

class TaskRequest(BaseModel):
    matrix_size: int = Field(..., ge=2, le=5000, description="Розмірність матриці N")
    max_iterations: int = Field(1000, ge=10, le=100000)
    precision: float = Field(1e-5, gt=0, lt=1)

@app.get("/health")
def health_check():
    """Ендпоінт для моніторингу та перевірки балансувальника"""
    return {
        "status": "healthy",
        "handled_by_node": NODE_ID
    }

@app.post("/api/tasks")
def create_task(task: TaskRequest):
    """Прийом задачі з валідацією обмежень (Критерій 1)"""
    if task.matrix_size > 5000:
        raise HTTPException(
            status_code=400, 
            detail="Перевищено максимальну трудомісткість: N не може бути більше 5000"
        )
    
    return {
        "task_id": "temp-task-uuid",
        "status": "QUEUED",
        "accepted_by_node": NODE_ID,
        "parameters": task.dict()
    }