from pydantic import BaseModel, ConfigDict, StrictStr, field_validator
from typing import List, Optional
from datetime import datetime
import json

class UserCreate(BaseModel):
    username: str
    password: str
    captcha_a: int
    captcha_b: int
    captcha_answer: int

class UserOut(BaseModel):
    id: int
    username: str
    model_config = ConfigDict(from_attributes=True)

class Token(BaseModel):
    access_token: str
    token_type: str

class Message(BaseModel):
    detail: str

class TaskCreate(BaseModel):
    equations: List[StrictStr]

class TaskOut(BaseModel):
    id: int
    equations: List[str]
    status: str
    result: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None
    progress: float
    server_running: Optional[str] = None
    server_canceled: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

    @field_validator('equations', mode='before')
    def parse_equations(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except json.JSONDecodeError:
                return []
        return v
