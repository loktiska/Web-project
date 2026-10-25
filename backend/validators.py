import re
from fastapi import HTTPException
VAR_REGEX = re.compile(r"[A-Za-z]\w*")

def validate_task_complexity(equations, max_equations=7, max_variables=5):
    if not isinstance(equations, list):
        raise HTTPException(status_code=400, detail="equations має бути списком рядків")

    if len(equations) == 0:
        raise HTTPException(status_code=400, detail="Потрібно хоча б одне рівняння")

    if len(equations) > max_equations:
        raise HTTPException(status_code=400, detail=f"Максимум {max_equations} рівнянь дозволено")

    vars_set = set()
    for eq in equations:
        if not isinstance(eq, str):
            raise HTTPException(status_code=400, detail="Кожне рівняння має бути рядком")
        eq = eq.strip()
        if eq.count('=') != 1:
            raise HTTPException(status_code=400, detail=f"Рівняння має містити рівно один '=': '{eq}'")
        for m in VAR_REGEX.findall(eq):
            vars_set.add(m)
            
    if len(vars_set) > max_variables:
        raise HTTPException(status_code=400, detail=f"Максимум {max_variables} змінних дозволено (знайдено {len(vars_set)})")
