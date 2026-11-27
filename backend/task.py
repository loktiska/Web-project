import json
import math
import os
import re
import threading
import time
from typing import Dict, List, Tuple

from database import SessionLocal
from models import Task

MAX_CONCURRENT_TASKS = int(os.getenv("MAX_CONCURRENT_TASKS", "2"))
JACOBI_STEP_DELAY = float(os.getenv("JACOBI_STEP_DELAY", "0.25"))
JACOBI_TOL = float(os.getenv("JACOBI_TOL", "1e-12"))
JACOBI_MAX_ITER = int(os.getenv("JACOBI_MAX_ITER", "2000"))

_TASK_SEMAPHORE = threading.Semaphore(MAX_CONCURRENT_TASKS)

_TERM_RE = re.compile(
    r"([+-]?\s*(?:\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?)?)\s*"
    r"([a-zA-Zа-яА-ЯіІїЇєЄґҐ_][a-zA-Zа-яА-ЯіІїЇєЄґҐ0-9_]*)"
)


def _parse_equations(equations: List[str]) -> Tuple[List[List[float]], List[float], List[str]]:
    if not equations:
        raise ValueError("Список рівнянь порожній.")

    parsed_rows: List[Tuple[Dict[str, float], float]] = []
    variables_order: List[str] = []

    for raw_eq in equations:
        eq = raw_eq.replace("−", "-").replace("–", "-").replace("—", "-").strip()
        if eq.count("=") != 1:
            raise ValueError(f"Некоректний формат рівняння: «{raw_eq}»")

        lhs, rhs_str = eq.split("=", 1)
        rhs_clean = rhs_str.replace(" ", "").replace(",", ".")
        try:
            rhs_val = float(rhs_clean)
        except ValueError as exc:
            raise ValueError(f"Некоректна права частина у рівнянні: «{raw_eq}»") from exc

        coeffs: Dict[str, float] = {}
        pos = 0
        lhs_trimmed = lhs.strip()

        for match in _TERM_RE.finditer(lhs_trimmed):
            between = lhs_trimmed[pos:match.start()].strip()
            if between:
                raise ValueError(f"Нерозпізнаний фрагмент «{between}» у рівнянні «{raw_eq}»")

            raw_coeff, var_name = match.group(1), match.group(2)
            coeff_clean = raw_coeff.replace(" ", "").replace(",", ".")
            if coeff_clean in {"", "+"}:
                val = 1.0
            elif coeff_clean == "-":
                val = -1.0
            else:
                try:
                    val = float(coeff_clean)
                except ValueError as exc:
                    raise ValueError(f"Некоректний коефіцієнт «{raw_coeff}» у «{raw_eq}»") from exc

            if var_name not in variables_order:
                variables_order.append(var_name)
            coeffs[var_name] = coeffs.get(var_name, 0.0) + val
            pos = match.end()

        tail = lhs_trimmed[pos:].strip()
        if tail:
            tail_clean = tail.replace(" ", "").replace(",", ".")
            try:
                rhs_val -= float(tail_clean)
            except ValueError as exc:
                raise ValueError(f"Некоректний вираз у рівнянні: «{raw_eq}»") from exc

        if not coeffs:
            raise ValueError(f"У рівнянні не знайдено змінних: «{raw_eq}»")

        parsed_rows.append((coeffs, rhs_val))

    n = len(variables_order)
    if len(parsed_rows) < n:
        raise ValueError(
            f"Недовизначена система: {len(parsed_rows)} рівнянь для {n} змінних."
        )

    matrix_a = [
        [row_coeffs.get(var, 0.0) for var in variables_order]
        for row_coeffs, _ in parsed_rows
    ]
    vector_b = [rhs for _, rhs in parsed_rows]
    return matrix_a, vector_b, variables_order


def _to_normal_system(
    a: List[List[float]], b: List[float]
) -> Tuple[List[List[float]], List[float]]:
    m = len(a)
    n = len(a[0])
    ata = [[0.0] * n for _ in range(n)]
    atb = [0.0] * n
    for i in range(n):
        for k in range(m):
            atb[i] += a[k][i] * b[k]
            for j in range(n):
                ata[i][j] += a[k][i] * a[k][j]
    return ata, atb


def _reorder_for_diagonal(
    a: List[List[float]], b: List[float]
) -> Tuple[List[List[float]], List[float]]:
    n = len(a)
    used = [False] * n
    new_a: List[List[float]] = []
    new_b: List[float] = []

    for col in range(n):
        best_row = -1
        best_score = -1.0
        for row in range(n):
            if used[row]:
                continue
            diag = abs(a[row][col])
            if diag == 0.0:
                continue
            off_diag = sum(abs(a[row][j]) for j in range(n) if j != col)
            score = diag / (off_diag + 1e-15)
            if score > best_score:
                best_score = score
                best_row = row

        if best_row == -1:
            raise ValueError(
                "Матриця вироджена або має нульовий діагональний елемент: метод Якобі неможливий."
            )
        used[best_row] = True
        new_a.append(a[best_row])
        new_b.append(b[best_row])

    return new_a, new_b


def _map_progress(raw_p: float) -> float:
    """Перші 30% шкали набираються швидко (за початкові 0..15% збіжності), далі — рівномірно."""
    clamped = min(1.0, max(0.0, raw_p))
    if clamped < 0.15:
        return 0.12 + (clamped / 0.15) * 0.18
    return 0.30 + ((clamped - 0.15) / 0.85) * 0.70


def process_task(task_id: int, server_port: int) -> None:
    acquired = False
    db = SessionLocal()
    try:
        task = db.query(Task).filter(Task.id == task_id).first()
        if not task or task.status == "cancelled":
            return

        _TASK_SEMAPHORE.acquire()
        acquired = True

        db.refresh(task)
        if task.status == "cancelled":
            return

        task.status = "running"
        task.server_running = str(server_port)
        task.progress = 0.12
        db.commit()

        raw_equations = (
            json.loads(task.equations)
            if isinstance(task.equations, str)
            else list(task.equations)
        )
        orig_a, orig_b, variables = _parse_equations(raw_equations)

        if len(orig_a) > len(variables):
            work_a, work_b = _to_normal_system(orig_a, orig_b)
        else:
            work_a, work_b = orig_a, orig_b

        a, b = _reorder_for_diagonal(work_a, work_b)
        n = len(variables)

        x = [0.0] * n
        initial_err = max(max((abs(val) for val in b), default=1.0), JACOBI_TOL * 100.0)
        current_progress = 0.12

        for iteration in range(1, JACOBI_MAX_ITER + 1):
            db.refresh(task)
            if task.status == "cancelled":
                return

            x_new = [0.0] * n
            for i in range(n):
                sigma = sum(a[i][j] * x[j] for j in range(n) if j != i)
                val = (b[i] - sigma) / a[i][i]
                if math.isnan(val) or math.isinf(val) or abs(val) > 1e15:
                    raise ValueError(
                        "Метод Якобі розбігається: матриця не має діагонального переважання."
                    )
                x_new[i] = val

            step_err = max(abs(x_new[i] - x[i]) for i in range(n))
            residual_err = max(
                abs(sum(a[i][j] * x_new[j] for j in range(n)) - b[i]) for i in range(n)
            )
            err = max(step_err, residual_err)
            x = x_new

            if err <= JACOBI_TOL:
                orig_residual = max(
                    abs(sum(orig_a[i][j] * x[j] for j in range(n)) - orig_b[i])
                    for i in range(len(orig_a))
                )
                if orig_residual > 1e-4:
                    raise ValueError(
                        "Перевизначена система рівнянь несумісна (не має точного розв’язку)."
                    )

                solution = {
                    variables[i]: (0.0 if abs(x[i]) < 1e-12 else round(x[i], 6))
                    for i in range(n)
                }
                task.status = "completed"
                task.progress = 1.0
                task.result = json.dumps(solution, ensure_ascii=False)
                db.commit()
                return

            if initial_err > JACOBI_TOL:
                log_ratio = math.log(initial_err / max(err, JACOBI_TOL)) / math.log(
                    initial_err / JACOBI_TOL
                )
            else:
                log_ratio = 0.0

            iter_ratio = iteration / JACOBI_MAX_ITER
            early_boost = min(0.15, iteration * 0.08)
            raw_progress = max(log_ratio, iter_ratio, early_boost)

            mapped = _map_progress(raw_progress)
            current_progress = min(0.99, max(current_progress, round(mapped, 4)))

            task.progress = current_progress
            db.commit()

            if JACOBI_STEP_DELAY > 0:
                delay = 0.04 if current_progress < 0.30 else JACOBI_STEP_DELAY
                time.sleep(delay)

        raise ValueError(
            f"Досягнуто ліміт {JACOBI_MAX_ITER} ітерацій без збіжності до заданої точності."
        )

    except Exception as exc:
        db.rollback()
        task = db.query(Task).filter(Task.id == task_id).first()
        if task and task.status != "cancelled":
            task.status = "failed"
            task.result = str(exc)
            db.commit()
    finally:
        if acquired:
            _TASK_SEMAPHORE.release()
        db.close()