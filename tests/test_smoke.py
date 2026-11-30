"""Смоук-тесты BioPhysLab: health, три модуля с моком ask_ai, пустой ответ AI, rate limit.

База данных и сессии полностью замоканы через app.dependency_overrides —
тесты не требуют PostgreSQL.
"""

import base64
from collections.abc import AsyncGenerator
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import Request, Response
from httpx import ASGITransport, AsyncClient

import app.routers.ecg as ecg_mod
import app.routers.explain as explain_mod
import app.routers.solver as solver_mod
import app.services.ai_client as ai_mod
from app.db import get_db
from app.deps import _RATE_LIMIT_STORE, get_or_create_session
from app.main import app


class FakeDB:
    """Заглушка AsyncSession: все методы — no-op."""

    async def execute(self, query):  # noqa: ANN001
        return SimpleNamespace(scalar_one_or_none=lambda: None)

    async def scalar(self, query):  # noqa: ANN001
        return 0

    async def commit(self) -> None:
        pass

    async def refresh(self, obj) -> None:  # noqa: ANN001
        pass

    def add(self, obj) -> None:  # noqa: ANN001
        # sync-метод, как у настоящего AsyncSession.add
        pass


async def fake_get_db() -> AsyncGenerator[FakeDB, None]:
    """Замок get_db — вместо реальной БД отдаём FakeDB."""
    yield FakeDB()


async def stub_session(request: Request, response: Response) -> SimpleNamespace:
    """Замок get_or_create_session: всегда одна и та же тестовая сессия."""
    return SimpleNamespace(id="test-session-id")


@pytest.fixture
async def client():
    """HTTP-клиент с замоканными БД и сессией; rate-limit хранилище чистится."""
    _RATE_LIMIT_STORE.clear()
    app.dependency_overrides[get_db] = fake_get_db
    app.dependency_overrides[get_or_create_session] = stub_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_or_create_session, None)


@pytest.mark.asyncio
async def test_health(client):
    """/health отвечает 200 и status=ok."""
    resp = await client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_ecg_mock(client):
    """POST /api/ecg с картинкой при мокнутом ask_ai → 200 и result."""
    # Реальный JPEG-заголовок: MIME определяется по магическим байтам.
    image_bytes = b"\xff\xd8\xff\xe0fake-jpeg-data"
    fake_ai = AsyncMock(return_value="Анализ ЭКГ: ритм синусовый, 70 уд/мин.")

    with patch.object(ecg_mod, "ask_ai", fake_ai):
        files = {
            "file": (
                "ecg.jpg",
                base64.b64decode(base64.b64encode(image_bytes)),
                "image/jpeg",
            )
        }
        resp = await client.post("/api/ecg", files=files)

    assert resp.status_code == 200
    body = resp.json()
    assert body["result"] == "Анализ ЭКГ: ритм синусовый, 70 уд/мин."
    # id присутствует (None с замоканной БД, число — с реальной)
    assert "id" in body
    # Время выполнения также возвращается клиенту (для «Выполнено за X.X сек»).
    assert isinstance(body["duration_ms"], int)
    assert body["duration_ms"] >= 0
    # ask_ai получил корректный MIME, определённый по магическим байтам.
    assert fake_ai.call_args.kwargs["image_mime"] == "image/jpeg"


@pytest.mark.asyncio
async def test_ecg_forged_content_type(client):
    """PNG-байты под меткой image/jpeg → MIME берётся из магических байт (png)."""
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"0" * 16
    fake_ai = AsyncMock(return_value="Анализ ЭКГ.")

    with patch.object(ecg_mod, "ask_ai", fake_ai):
        files = {"file": ("ecg.png", png_bytes, "image/png")}
        resp = await client.post("/api/ecg", files=files)

    assert resp.status_code == 200
    assert fake_ai.call_args.kwargs["image_mime"] == "image/png"


@pytest.mark.asyncio
async def test_ecg_not_an_image(client):
    """Байты без PNG/JPEG-заголовка → 400, даже если Content-Type врёт."""
    fake_ai = _make_fake_ai("Анализ ЭКГ.")

    with patch.object(ecg_mod, "ask_ai", fake_ai):
        files = {"file": ("fake.png", b"plain-text-bytes", "image/png")}
        resp = await client.post("/api/ecg", files=files)

    assert resp.status_code == 400
    assert "не является корректным изображением" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_solver_mock(client):
    """POST /api/solver при мокнутом ask_ai → 200 и result."""
    fake_ai = AsyncMock(return_value="Дано: ... План: ... Численный ответ можете получить...")

    with patch.object(solver_mod, "ask_ai", fake_ai):
        resp = await client.post(
            "/api/solver", json={"task": "Найти энергию конденсатора 10 мкФ при 100 В"}
        )

    assert resp.status_code == 200
    assert "Дано" in resp.json()["result"]
    assert isinstance(resp.json()["duration_ms"], int)
    prompt_sent = fake_ai.call_args.args[0]
    assert "Готовый числовой ответ давать строго запрещено" in prompt_sent


@pytest.mark.asyncio
async def test_solver_modes(client):
    """POST /api/solver с mode=explain и mode=solve использует разные промпты."""
    fake_explain = AsyncMock(return_value="Алгоритм решения без ответа")
    fake_solve = AsyncMock(return_value="Полное решение. Ответ: -89 мВ")

    task = "Рассчитайте потенциал Нернста для K+ при 37°C (140 и 4 ммоль/л)"

    with patch.object(solver_mod, "ask_ai", fake_explain):
        resp_explain = await client.post(
            "/api/solver", json={"task": task, "mode": "explain"}
        )

    with patch.object(solver_mod, "ask_ai", fake_solve):
        resp_solve = await client.post(
            "/api/solver", json={"task": task, "mode": "solve"}
        )

    assert resp_explain.status_code == 200
    assert resp_solve.status_code == 200
    assert resp_explain.json()["result"] != resp_solve.json()["result"]
    assert "Готовый числовой ответ давать строго запрещено" in fake_explain.call_args.args[0]
    assert "итоговым числовым ответом" in fake_solve.call_args.args[0]


@pytest.mark.asyncio
async def test_solver_query_mode(client):
    """POST /api/solver?mode=solve также включает режим полного решения."""
    fake_ai = AsyncMock(return_value="Ответ: 42")

    with patch.object(solver_mod, "ask_ai", fake_ai):
        resp = await client.post(
            "/api/solver?mode=solve",
            json={"task": "Рассчитайте потенциал Нернста для K+"},
        )

    assert resp.status_code == 200
    assert "итоговым числовым ответом" in fake_ai.call_args.args[0]


@pytest.mark.asyncio
async def test_explain_mock(client):
    """POST /api/explain при мокнутом ask_ai → 200 и result."""
    fake_ai = _make_fake_ai("Диффузия — это перемещение молекул из области...")

    with patch.object(explain_mod, "ask_ai", fake_ai):
        resp = await client.post(
            "/api/explain", json={"topic": "диффузия", "level": "студент"}
        )

    assert resp.status_code == 200
    assert "перемещение" in resp.json()["result"]
    assert isinstance(resp.json()["duration_ms"], int)


def test_strip_ui_tags():
    """Служебные UI-теги удаляются, а обычный Markdown сохраняется."""
    source = "# Заголовок <box tone='info'>текст</box> <AsyncImage src='x' /> <text>ок</text>"

    assert ai_mod._strip_ui_tags(source) == "# Заголовок текст  ок"


@pytest.mark.asyncio
async def test_empty_ai_response(client):
    """Провайдер вернул пустой текст → ask_ai даёт 502 (для любого провайдера)."""
    async def fake_provider(
        prompt: str, image_b64: str | None, image_mime: str
    ) -> str | None:
        return "   "  # пустой/whitespace ответ провайдера

    # Мокаем оба провайдера: тест не должен зависеть от AI_PROVIDER в .env.
    with patch.object(ai_mod, "_ask_gemini", fake_provider), \
         patch.object(ai_mod, "_ask_openai", fake_provider):
        resp = await client.post("/api/solver", json={"task": "Задача про осмос"})

    assert resp.status_code == 502
    assert resp.json()["detail"] == "AI вернул пустой ответ"


@pytest.mark.asyncio
async def test_rate_limit(client):
    """RATE_LIMIT_PER_HOUR=2: третий запрос той же сессии → 429."""
    from app.config import settings

    fake_ai = _make_fake_ai("ок")

    with patch.object(settings, "RATE_LIMIT_PER_HOUR", 2), \
         patch.object(solver_mod, "ask_ai", fake_ai):
        _RATE_LIMIT_STORE.clear()
        resp1 = await client.post("/api/solver", json={"task": "Задача один"})
        resp2 = await client.post("/api/solver", json={"task": "Задача два"})
        resp3 = await client.post("/api/solver", json={"task": "Задача три"})

    assert resp1.status_code == 200
    assert resp2.status_code == 200
    assert resp3.status_code == 429
    assert resp3.json()["detail"] == "Слишком много запросов. Попробуйте позже."


def _make_fake_ai(answer: str):
    """Фабрика мока ask_ai с заданным ответом."""

    async def fake_ai(
        prompt: str,
        image_b64: str | None = None,
        module: str = "unknown",
        image_mime: str = "image/jpeg",
    ) -> str:
        return answer

    return fake_ai
