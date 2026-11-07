import ast
import re
import json
import time
import logging
from datetime import datetime
from database import SessionLocal
from sqlalchemy.orm import Session
from models import Task
import sympy
import concurrent.futures

logger = logging.getLogger(__name__)
MAX_EXECUTION_TIME = 300  
VAR_REGEX = re.compile(r"[A-Za-z]\w*")
ALLOWED_AST_NODES = (
    ast.Expression,
    ast.BinOp,
    ast.UnaryOp,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.FloorDiv,
    ast.Mod,
    ast.Pow,
    ast.UAdd,
    ast.USub,
    ast.Name,
    ast.Load,
    ast.Constant,
)


def validate_expression(expression: str, safe_locals: dict) -> None:
    parsed = ast.parse(expression, mode="eval")
    for node in ast.walk(parsed):
        if not isinstance(node, ALLOWED_AST_NODES):
            raise ValueError("Рівняння містить недозволену операцію.")
        if isinstance(node, ast.Name) and node.id not in safe_locals:
            raise ValueError(f"Невідома змінна: {node.id}")
        if isinstance(node, ast.Constant) and not isinstance(node.value, (int, float)):
            raise ValueError("Рівняння містить недозволене значення.")

def add_multiplication_symbols(eq_str: str) -> str:
    return re.sub(r'(\d)([a-zA-Z])', r'\1*\2', eq_str)

def cpu_intensive_calculation(iterations=20000):
    result = 1.0
    for _ in range(1, iterations + 1):
        result = result / 1.0000001 * 1.0000001 
    return result

def cpu_intensive_factorial(n: int) -> int:
    if n < 0:
        raise ValueError("Факторіал не визначений для від'ємних чисел")
    if n > 100000:
        raise ValueError(f"Факторіал {n}! занадто великий (максимум 100000)")

    if n == 0 or n == 1:
        return 1

    result = 1
    for i in range(2, n + 1):
        cpu_intensive_calculation(iterations=500000) 
        result *= i
        logger.info(f"Обчислення факторіалу: {i}/{n}")

    return result

def detect_and_evaluate_factorials(eq_str: str) -> str:
    factorial_pattern = re.compile(r'(?<![\w.])(-?\d+)!')

    def compute_factorial(match):
        n = int(match.group(1))
        return str(cpu_intensive_factorial(n)) 

    return factorial_pattern.sub(compute_factorial, eq_str)

def solve_linear_equations(equations: list[str], progress_callback=None) -> dict:

    all_vars = set()

    for eq_str in equations:
        all_vars.update(VAR_REGEX.findall(eq_str))

    if not all_vars:
        raise ValueError("У рівняннях не знайдено жодної змінної.")

    safe_locals = {var: sympy.Symbol(var) for var in all_vars}
    safe_locals['factorial'] = sympy.factorial
    sympy_eqs = []

    for eq_str in equations:
        eq_str_with_factorials = detect_and_evaluate_factorials(eq_str)
        eq_str_fixed = add_multiplication_symbols(eq_str_with_factorials)
        lhs, rhs = map(str.strip, eq_str_fixed.split("="))
        validate_expression(lhs, safe_locals)
        validate_expression(rhs, safe_locals)
        lhs_expr = sympy.sympify(lhs, locals=safe_locals)
        rhs_expr = sympy.sympify(rhs, locals=safe_locals)

        sympy_eqs.append(sympy.Eq(lhs_expr, rhs_expr))

    if progress_callback:
        for step in range(1, 9):
            progress_callback(step / 10)
            time.sleep(0.1)

    solution = sympy.solve(sympy_eqs, list(safe_locals.values()), dict=True)

    if not solution:
        raise ValueError("Не вдалося знайти розв'язок.")
    return {
        str(k):
            float(v) if v.is_number
            else str(v)
        for sol in solution for k, v in sol.items()
    }

class TaskContext:  
    def __init__(self, db: Session, task: Task):
        self.db = db
        self.task = task

    def check_cancel(self):
        self.db.refresh(self.task)
        if self.task.status == "cancelled":
            running_server = self.task.server_running or "невідомо"
            canceled_server = self.task.server_canceled or "невідомо"
            raise InterruptedError(f"Задачу скасовано сервером {canceled_server} (виконував сервер {running_server})")

    def update(self, progress: float, message: str):
        self.check_cancel()
        self.task.progress = progress
        self.task.result = message 
        self.db.commit()

    def complete(self, solution: dict):
        self.check_cancel()
        self.task.result = json.dumps(solution, ensure_ascii=False)
        self.task.progress = 1.0
        self.task.status = "completed"
        self.task.completed_at = datetime.now()
        self.db.commit()

    def fail(self, error_message: str):
        self.task.status = "failed"
        self.task.result = error_message
        self.task.progress = 1.0
        self.task.completed_at = datetime.now()
        self.db.commit()

    def cancel(self, cancel_message: str):
        self.task.result = cancel_message
        self.task.progress = 1.0
        self.task.status = "cancelled"
        self.task.completed_at = datetime.now()
        self.db.commit()

def _run_solver_with_timeout(equations, progress_callback):
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        future = executor.submit(solve_linear_equations, equations, progress_callback)
        return future.result(timeout=MAX_EXECUTION_TIME)


def process_task(task_id: int, server_port: int):
    with SessionLocal() as db:
        task = db.query(Task).filter(Task.id == task_id).first()
        if not task:
            logger.warning(f"Задача {task_id} не знайдена для обробки.")
            return
        claimed = (
            db.query(Task)
            .filter(Task.id == task_id, Task.status != "cancelled")
            .update(
                {Task.server_running: str(server_port), Task.status: "running"},
                synchronize_session=False,
            )
        )
        db.commit()
        if not claimed:
            logger.info(f"Задача {task_id} була скасована до початку обробки.")
            return
        db.refresh(task)
        context = TaskContext(db, task)
        try:
            context.update(progress=0.1, message="Етап 1: Ініціалізація")
            time.sleep(1)
            equations = json.loads(task.equations)
            def update_progress(p: float):
                new_progress = 0.2 + p * 0.6
                context.update(
                    progress=new_progress,
                    message=f"Етап 2: Обчислення ({int(new_progress*100)}%)"
                )
            context.update(progress=0.2, message="Етап 2: Підготовка до обчислень...")
            time.sleep(1)
            solution = _run_solver_with_timeout(equations, update_progress)
            context.update(progress=0.9, message="Етап 3: Завершення")
            time.sleep(1)
            context.complete(solution)
        except InterruptedError as e:
            context.cancel(str(e))
            logger.info(f"Задача {task_id} скасована: {e}")
        except Exception as e:
            error_msg = f"Помилка: {str(e)}"
            context.fail(error_msg)
            logger.error(f"Задача {task_id} провалилася: {e}", exc_info=True)
