"""Роутер модуля решения задач по биофизике."""

import time
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.deps import (
    get_current_user_optional,
    get_or_create_session,
    log_usage,
    rate_limit,
)
from app.models import ModuleName, Session, User
from app.prompts import (
    OFF_TOPIC_MARKER,
    SOLVER_PROMPT_EXPLAIN,
    SOLVER_PROMPT_SOLVE,
)
from app.services.ai_client import ask_ai

router = APIRouter(tags=["solver"])

SolverMode = Literal["explain", "solve"]


class SolverRequest(BaseModel):
    """Тело запроса /api/solver: текст задачи по биофизике и режим."""

    task: str = Field(min_length=5, max_length=5000, description="Условие задачи")
    mode: SolverMode = Field(
        default="explain",
        description="Режим работы: 'explain' (объяснение без ответа) или 'solve' (полное решение с ответом)",
    )


@router.post("/solver", response_model=None)
async def solve_task(
    body: SolverRequest,
    request: Request,
    response: Response,
    mode: SolverMode | None = Query(
        default=None,
        description="Необязательный query-параметр режима (переопределяет mode из тела запроса)",
    ),
    db: AsyncSession = Depends(get_db),
    session: Session = Depends(get_or_create_session),
    user: User | None = Depends(get_current_user_optional),
) -> dict[str, str | int | None]:
    """Объясняет алгоритм решения (mode='explain') или даёт полное решение задачи (mode='solve')."""
    rate_limit(request.cookies.get("biophyslab_sid") or session.id)

    effective_mode = mode if mode is not None else body.mode
    prompt = SOLVER_PROMPT_SOLVE if effective_mode == "solve" else SOLVER_PROMPT_EXPLAIN

    started = time.monotonic()
    result = await ask_ai(prompt.format(task=body.task), module="solver")
    duration_ms = round((time.monotonic() - started) * 1000)

    # Safety guard: off-topic запрос не сохраняется в историю.
    if result.startswith(OFF_TOPIC_MARKER):
        return {"result": result, "id": None, "duration_ms": duration_ms}

    entry = await log_usage(
        db,
        session.id,
        ModuleName.solver,
        duration_ms,
        request_text=body.task,
        response_text=result,
        user_id=user.id if user else None,
    )
    return {"result": result, "id": entry.id, "duration_ms": duration_ms}
