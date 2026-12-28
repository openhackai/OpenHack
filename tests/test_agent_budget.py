"""Opt-in spend / wall-clock backstops for the agent loop.

With the iteration cutoff removed, a run that keeps producing novel output has
no bound other than the stale-turn stop. `agent_max_cost_usd` and
`agent_max_runtime_s` give operators a hard ceiling. Both default to 0
(unlimited) so existing behaviour is unchanged.

These tests are hermetic: they never depend on real wall-clock scheduling (the
runtime cap is driven by a fake clock) and never read the developer's loaded
settings (defaults are asserted on the Settings class, and every behavioural
test pins both caps explicitly).
"""

import asyncio
import time as _time

import httpx
import pytest
from openai import BadRequestError

from openhack.agents.coordinator import CoordinatorAgent, CoordinatorBudgetExceeded
from openhack.agents.llm import LLMResponse, ToolCall
from openhack.agents.session import Session
from openhack.config import Settings, settings
from openhack.tui import OpenHackApp

from tests.test_no_iteration_cutoff import _ProbeAgent, _UniqueResultTools


class _FakeTime:
    """Deterministic stand-in for the ``time`` module the agent loop reads.

    Only ``monotonic`` is faked (the loop and the budget check read the wall
    clock through it); every other attribute delegates to the real module so
    nothing else changes. The test advances the clock explicitly, so the runtime
    cap trips on a fixed iteration count instead of depending on real scheduling
    — which is what made the old ``asyncio.sleep``-based test flaky on busy CI
    runners (Greptile P2).
    """

    def __init__(self):
        self.now = 0.0

    def monotonic(self):
        return self.now

    def __getattr__(self, name):
        return getattr(_time, name)

    def advance(self, seconds):
        self.now += seconds


def _context_length_error() -> BadRequestError:
    req = httpx.Request("POST", "http://test")
    resp = httpx.Response(400, request=req)
    return BadRequestError(
        "This model's maximum context length is 128000 tokens",
        response=resp,
        body=None,
    )


class _CostlyLLM:
    """Productive forever (never finish_task); every call costs `cost_per_call`."""

    model = "test-model"
    provider = "test-provider"

    def __init__(self, cost_per_call: float = 0.0, runtime_per_call: float = 0.0, clock=None):
        self.cost_per_call = cost_per_call
        self.runtime_per_call = runtime_per_call
        self.clock = clock
        self.calls = 0
        self.event_callback = None

    async def chat(self, **kwargs):
        self.calls += 1
        if self.clock is not None:
            self.clock.advance(self.runtime_per_call)
        return LLMResponse(
            tool_calls=[
                ToolCall(id=f"p{self.calls}", name="probe", arguments={"n": self.calls})
            ],
            finish_reason="tool_calls",
            model_call_id=f"m{self.calls}",
            cost=self.cost_per_call,
        )


class _OverflowLLM:
    """First call runs past the runtime cap, then fails with a context-length error.

    Models the P1 case where the *first* model call exceeds agent_max_runtime_s
    before it errors: the compaction retry must not fire another request past the
    deadline.
    """

    model = "test-model"
    provider = "test-provider"

    def __init__(self, runtime_per_call: float, clock):
        self.runtime_per_call = runtime_per_call
        self.clock = clock
        self.calls = 0
        self.event_callback = None

    async def chat(self, **kwargs):
        self.calls += 1
        self.clock.advance(self.runtime_per_call)
        raise _context_length_error()


def _run(tmp_path, llm, monkeypatch, max_calls=50):
    session = Session(str(tmp_path), persist_events=False)
    tools = _UniqueResultTools(tmp_path, include_agent_tools=True, session=session)
    agent = _ProbeAgent(llm, tools, session)
    # Safety net so a regression in the cap can't hang the suite.
    monkeypatch.setattr(settings, "agent_max_iterations", max_calls)
    return session, asyncio.run(agent.run("go"))


def test_defaults_are_unlimited():
    # Assert the *declared* defaults, not the live settings object: a developer
    # with AGENT_MAX_COST_USD / AGENT_MAX_RUNTIME_S in their env or ~/.openhack
    # config must not change what this test proves (Greptile P2).
    assert Settings.model_fields["agent_max_cost_usd"].default == 0.0
    assert Settings.model_fields["agent_max_runtime_s"].default == 0.0


def test_cost_cap_stops_the_loop(tmp_path, monkeypatch):
    # Pin BOTH caps so a local agent_max_runtime_s can't stop the loop first.
    monkeypatch.setattr(settings, "agent_max_cost_usd", 0.25)
    monkeypatch.setattr(settings, "agent_max_runtime_s", 0.0)
    llm = _CostlyLLM(cost_per_call=0.10)

    session, result = _run(tmp_path, llm, monkeypatch)

    # 3 calls -> $0.30 >= $0.25, checked before the 4th call.
    assert llm.calls == 3
    assert result["error"] == "Budget exceeded"
    assert "agent_max_cost_usd" in result["detail"]
    assert any(
        e.event_type == "agent_loop_stopped"
        and (e.data or {}).get("reason") == "budget_exceeded"
        for e in session.events
    )


def test_runtime_cap_stops_the_loop(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "agent_max_cost_usd", 0.0)
    monkeypatch.setattr(settings, "agent_max_runtime_s", 0.2)
    clock = _FakeTime()
    # The agent loop reads the wall clock via base.time.monotonic; swap in the
    # fake so the cap trips on a fixed iteration count, not real scheduling.
    monkeypatch.setattr("openhack.agents.base.time", clock)
    llm = _CostlyLLM(runtime_per_call=0.1, clock=clock)

    session, result = _run(tmp_path, llm, monkeypatch)

    assert result["error"] == "Budget exceeded"
    assert "agent_max_runtime_s" in result["detail"]
    # Deterministic: 0.0 -> 0.1 -> 0.2; the cap trips before the 3rd call.
    assert llm.calls == 2


def test_context_overflow_retry_respects_runtime_cap(tmp_path, monkeypatch):
    # P1 regression: the first call runs past the runtime cap and then fails with
    # a context-length error. The compaction retry must NOT fire another request.
    monkeypatch.setattr(settings, "agent_max_cost_usd", 0.0)
    monkeypatch.setattr(settings, "agent_max_runtime_s", 0.2)
    clock = _FakeTime()
    monkeypatch.setattr("openhack.agents.base.time", clock)
    llm = _OverflowLLM(runtime_per_call=0.3, clock=clock)

    session, result = _run(tmp_path, llm, monkeypatch)

    assert llm.calls == 1  # the retry never happened
    assert result["error"] == "Budget exceeded"
    assert "agent_max_runtime_s" in result["detail"]


def test_caps_disabled_do_not_interfere(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "agent_max_cost_usd", 0.0)
    monkeypatch.setattr(settings, "agent_max_runtime_s", 0.0)
    llm = _CostlyLLM(cost_per_call=100.0)

    _, result = _run(tmp_path, llm, monkeypatch, max_calls=7)

    # Only the iteration backstop (7) stops it, not the budget.
    assert llm.calls == 7
    assert result["error"] == "Max iterations reached"


def test_budget_stop_is_reported_incomplete_not_completed():
    result = {"error": "Budget exceeded", "detail": "x", "partial_result": ""}
    assert OpenHackApp._agent_result_status(result) == "incomplete"


# ── Coordinator-direct model calls (P1: those calls bypass _agent_loop) ──────

class _StubLLM:
    """Minimal llm for constructing a CoordinatorAgent without network access."""

    model = "test-model"
    provider = "test-provider"
    prompt_cache_key = None
    event_callback = None


class _RecordingLLMClient:
    """Stand-in for coordinator.LLMClient that records (but never makes) calls."""

    calls = 0

    def __init__(self, **kwargs):
        pass

    async def chat(self, **kwargs):
        type(self).calls += 1
        return LLMResponse(
            content="[]", tool_calls=[], finish_reason="stop", model_call_id="m", cost=0.0
        )


def test_coordinator_direct_call_respects_cost_cap(tmp_path, monkeypatch):
    # The coordinator's own model calls (feature extraction / researcher
    # authoring) bypass _agent_loop, so they must guard the session cap before
    # spending. Over budget -> raise before any billable call.
    monkeypatch.setattr(settings, "agent_max_cost_usd", 0.5)
    monkeypatch.setattr(settings, "agent_max_runtime_s", 0.0)
    monkeypatch.setattr(settings, "checkpoint_enabled", False)
    monkeypatch.setattr("openhack.agents.coordinator.LLMClient", _RecordingLLMClient)
    _RecordingLLMClient.calls = 0

    session = Session(str(tmp_path), persist_events=False)
    session.total_cost = 1.0  # already over the 0.5 cap
    tools = _UniqueResultTools(tmp_path, include_agent_tools=True, session=session)
    coord = CoordinatorAgent(_StubLLM(), tools, session)
    coord._loop_started = 0.0

    with pytest.raises(CoordinatorBudgetExceeded) as ei:
        asyncio.run(coord._write_app_specific_researchers("recon summary"))
    assert _RecordingLLMClient.calls == 0  # never spent
    assert "agent_max_cost_usd" in str(ei.value)


def test_coordinator_budget_guard_is_quiet_under_cap(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "agent_max_cost_usd", 0.5)
    monkeypatch.setattr(settings, "agent_max_runtime_s", 0.0)
    monkeypatch.setattr(settings, "checkpoint_enabled", False)

    session = Session(str(tmp_path), persist_events=False)
    session.total_cost = 0.1  # under the 0.5 cap
    coord = CoordinatorAgent(
        _StubLLM(), _UniqueResultTools(tmp_path, include_agent_tools=True, session=session), session
    )
    coord._loop_started = 0.0

    assert coord._budget_reason() is None
    coord._raise_if_over_budget()  # must not raise
