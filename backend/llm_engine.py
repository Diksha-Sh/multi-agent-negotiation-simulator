"""LLM Reasoning Engine for the Multi-Agent Negotiation Simulator (Task 2).

Plugs into the Orchestrator:

    from backend.llm_engine import make_agent_engine
    engine = make_agent_engine(max_rounds=orchestrator.max_rounds)
    final_state = orchestrator.run_loop(engine)

or, with the default round count of the scenario:

    from backend.llm_engine import my_agent_engine
    final_state = orchestrator.run_loop(my_agent_engine)

How one turn is decided:

1. Strategy. A rule-based strategy works out the recommended move: the
   opening anchor, a time-based concession that depends on the personality,
   and when to accept. If Harini's counteroffer module
   (backend/counteroffer.py, evaluate_offer) is present, its decision is
   used as well.
2. LLM. The agent's prompt (persona, goal, constraints, limits,
   personality, full history and the recommended move) is sent to an
   OpenAI-compatible chat API (Groq by default). The LLM answers with
   action, offer, reasoning and stance as JSON.
3. Guardrails. The answer is checked: valid action and stance, every offer
   inside the agent's hard limits, no going back on earlier concessions,
   and accept/reject only when allowed. Anything invalid is corrected.
4. Fallback. Without an API key, or when the LLM call fails, the
   recommended move is used with a template reasoning, so negotiations and
   tests always run.

Settings come from environment variables or a .env file in the project root
(see .env.example): LLM_API_KEY, LLM_BASE_URL, LLM_MODEL, LLM_TEMPERATURE,
LLM_TIMEOUT, LLM_ENABLED.
"""

from __future__ import annotations

import json
import logging
import math
import os
import random
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Optional

from backend.orchestrator import NegotiationState, Turn

logger = logging.getLogger(__name__)

ROOT_DIR = Path(__file__).resolve().parent.parent
PERSONALITIES_FILE = ROOT_DIR / "scenarios" / "personalities.json"

ACTIONS = ("accept", "counter", "reject")
STANCES = ("firm", "flexible", "urgent")
DEFAULT_MAX_ROUNDS = 10

# How far beyond its target an agent opens (share of its negotiating room).
OPENING_ANCHOR = {"Aggressive": 1.0, "Collaborative": 0.4, "Risk-Averse": 0.2}

# Concession curve: offer = opening + (limit - opening) * progress ** (1 / beta).
# beta < 1 concedes late (holds out), beta > 1 concedes early.
CONCESSION_BETA = {"Aggressive": 0.4, "Collaborative": 1.0, "Risk-Averse": 2.0}

# Room to negotiate when the goal names no target beyond the hard limit.
DEFAULT_ROOM = 0.20

DEFAULT_BASE_URL = "https://api.groq.com/openai/v1"
DEFAULT_MODEL = "openai/gpt-oss-120b"
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
GEMINI_MODEL = "gemini-2.5-flash"


# ============================================================================
# 1. Settings
# ============================================================================

def _load_dotenv() -> None:
    """Read KEY=VALUE lines from .env files without overriding real env vars."""
    for path in (ROOT_DIR / ".env", ROOT_DIR / "backend" / ".env"):
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


def get_llm_settings() -> dict[str, Any]:
    """Return the LLM settings. The API key is never logged or returned by the API."""
    _load_dotenv()
    llm_key = os.getenv("LLM_API_KEY", "").strip()
    gemini_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    api_key = llm_key or gemini_key or groq_key or openai_key

    explicit_base = os.getenv("LLM_BASE_URL", "").strip()
    explicit_model = os.getenv("LLM_MODEL", "").strip()
    is_gemini = bool(
        (not llm_key and not groq_key and not openai_key and gemini_key)
        or api_key.startswith("AIza")
        or "generativelanguage.googleapis.com" in explicit_base
    )

    default_base = GEMINI_BASE_URL if is_gemini else DEFAULT_BASE_URL
    default_model = GEMINI_MODEL if is_gemini else DEFAULT_MODEL
    enabled = os.getenv("LLM_ENABLED", "true").strip().lower() not in ("0", "false", "no", "off")
    return {
        "api_key": api_key,
        "base_url": (explicit_base or default_base).rstrip("/"),
        "model": explicit_model or default_model,
        "temperature": float(os.getenv("LLM_TEMPERATURE", "0.4")),
        "timeout": float(os.getenv("LLM_TIMEOUT", "30")),
        "max_tokens": int(os.getenv("LLM_MAX_TOKENS", "1500")),
        "enabled": enabled and bool(api_key),
    }


def engine_status() -> dict[str, Any]:
    """Which mode the engine runs in, for the API and the UI (no secrets)."""
    s = get_llm_settings()
    return {
        "mode": "llm" if s["enabled"] else "rule-based",
        "model": s["model"] if s["enabled"] else None,
        "base_url": s["base_url"] if s["enabled"] else None,
        "counteroffer_module": _counteroffer_fn() is not None,
    }


@lru_cache(maxsize=1)
def _personality_profiles() -> dict[str, dict[str, Any]]:
    try:
        with open(PERSONALITIES_FILE, encoding="utf-8-sig") as f:
            return {p["name"]: p for p in json.load(f)}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def _counteroffer_fn() -> Callable[[dict, dict], dict]:
    """Return Harini's integrated offer evaluator."""
    from backend.counteroffer import evaluate_offer

    return evaluate_offer


# ============================================================================
# 2. Reading an agent and the history
# ============================================================================

def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _personality(agent: dict[str, Any]) -> str:
    value = str(agent.get("personality") or agent.get("default_personality") or "Collaborative")
    for name in OPENING_ANCHOR:
        if value.strip().lower() == name.lower():
            return name
    return "Collaborative"


def _limits(agent: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """{item: {"type": "min"|"max", "value": float, "unit": str}} for numeric limits."""
    result: dict[str, dict[str, Any]] = {}
    for lim in agent.get("limits") or []:
        if not isinstance(lim, dict):
            continue
        item, l_type, value = lim.get("item"), str(lim.get("type", "")).lower(), lim.get("value")
        if isinstance(item, str) and item.strip() and l_type in ("min", "max") and _is_number(value):
            result[item.strip()] = {"type": l_type, "value": float(value), "unit": str(lim.get("unit", ""))}
    return result


NUMBER_WORDS = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
                "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10"}


def _goal_numbers(goal: str) -> list[tuple[int, float]]:
    """(position, value) for every number in the goal, including 'two', 'three', ..."""
    text = re.sub(r"\b(" + "|".join(NUMBER_WORDS) + r")\b",
                  lambda m: NUMBER_WORDS[m.group(1).lower()].ljust(len(m.group(1))), goal, flags=re.IGNORECASE)
    return [(m.start(), float(m.group().replace(",", "")))
            for m in re.finditer(r"(?<![A-Za-z0-9])\d[\d,]*(?:\.\d+)?", text)]


def _item_spans(goal: str, item: str) -> list[tuple[int, int]]:
    """(start, end) of every goal word that matches a word of the item name (e.g. 'remote' for remote_days)."""
    words = [w[:5] for w in re.split(r"[_\s]+", item.lower()) if len(w) > 2]
    return [(m.start(), m.end()) for w in words for m in re.finditer(r"\b" + re.escape(w) + r"\w*", goal.lower())]


def _gap(pos: int, span: tuple[int, int]) -> int:
    start, end = span
    return 0 if start <= pos <= end else min(abs(pos - start), abs(pos - end))


def _goal_target(agent: dict[str, Any], item: str, limit: dict[str, Any]) -> float:
    """The value the agent hopes for: agent["targets"], else the number in the goal that belongs to this item."""
    targets = agent.get("targets")
    target = None
    if isinstance(targets, dict) and _is_number(targets.get(item)):
        target = float(targets[item])
    else:
        goal = str(agent.get("goal", ""))
        items = [i for i in _limits(agent)] or [item]
        spans = {i: _item_spans(goal, i) for i in items}
        for pos, value in _goal_numbers(goal):
            # Give each number to the item mentioned closest to it.
            distances = {i: min(_gap(pos, sp) for sp in ss) for i, ss in spans.items() if ss}
            if distances and min(distances, key=distances.get) == item:
                target = value
                break
        if target is None and len(items) == 1:
            numbers = _goal_numbers(goal)
            if len(numbers) == 1:
                target = numbers[0][1]
    if target is None:
        target = limit["value"]
    # Never on the wrong side of the hard limit.
    return min(target, limit["value"]) if limit["type"] == "max" else max(target, limit["value"])


def _better_for_me(a: float, b: float, l_type: str) -> bool:
    """True if value a is at least as good as b for an agent with this limit type."""
    return a <= b if l_type == "max" else a >= b


def _within(value: float, limit: dict[str, Any]) -> bool:
    return value <= limit["value"] if limit["type"] == "max" else value >= limit["value"]


def _feasible_range(
    state: NegotiationState, item: str
) -> Optional[tuple[float, float]]:
    """Return the shared hard-limit interval, or None when no interval exists."""
    lower = float("-inf")
    upper = float("inf")
    found = False
    for agent in state.agents:
        limit = _limits(agent).get(item)
        if not limit:
            continue
        found = True
        if limit["type"] == "min":
            lower = max(lower, limit["value"])
        else:
            upper = min(upper, limit["value"])
    if not found or lower > upper:
        return None
    return lower, upper


def _within_all_limits(value: float, item: str, state: NegotiationState) -> bool:
    """Check a term against every agent's hard limit for that issue."""
    limits = [_limits(agent).get(item) for agent in state.agents]
    return all(not limit or _within(value, limit) for limit in limits)


def _all_limit_items(state: NegotiationState) -> set[str]:
    """Return every issue any participant requires in an offer."""
    return {item for agent in state.agents for item in _limits(agent)}


def _constrain_offer(
    offer: dict[str, Any], state: NegotiationState
) -> dict[str, Any]:
    """Keep terms inside the shared hard-limit interval when one exists."""
    constrained = dict(offer)
    for item, value in constrained.items():
        feasible = _feasible_range(state, item)
        if feasible is not None and _is_number(value):
            value = min(feasible[1], max(feasible[0], float(value)))
            limits = [_limits(agent).get(item) for agent in state.agents]
            present_limits = [entry for entry in limits if entry]
            integer = any(
                "day" in str(entry.get("unit", "")).lower()
                or abs(entry["value"]) >= 1000
                for entry in present_limits
            )
            if integer:
                value = int(round(value))
                if value < feasible[0]:
                    value = math.ceil(feasible[0])
                if value > feasible[1]:
                    value = math.floor(feasible[1])
            constrained[item] = value
    return constrained


def _clamp(value: float, limit: dict[str, Any]) -> float:
    return min(value, limit["value"]) if limit["type"] == "max" else max(value, limit["value"])


def _tidy(value: float, limit: dict[str, Any]) -> float | int:
    """Round to a sensible precision without crossing the hard limit."""
    unit = limit.get("unit", "").lower()
    if "day" in unit or abs(limit["value"]) >= 1000:
        return int(_clamp(round(value), limit))
    rounded = round(value, 2)
    if not _within(rounded, limit):
        rounded = limit["value"]
    return rounded


def _last_offer(state: NegotiationState, agent_id: str, mine: bool) -> Optional[dict[str, Any]]:
    """The latest offer made by this agent (mine=True) or by anyone else (mine=False)."""
    for turn in reversed(state.history):
        if (turn.get("agent_id") == agent_id) == mine and isinstance(turn.get("offer"), dict) and turn["offer"]:
            return turn["offer"]
    return None


# ============================================================================
# 3. Rule-based strategy (the recommended move)
# ============================================================================

def _progress(state: NegotiationState, max_rounds: int) -> float:
    """0.0 on the first turn, 1.0 on the last turn."""
    if max_rounds <= 1:
        return 1.0
    return min(1.0, max(0.0, state.round / (max_rounds - 1)))


def _opening(agent: dict[str, Any], item: str, limit: dict[str, Any], personality: str) -> float:
    target = _goal_target(agent, item, limit)
    if target == limit["value"]:
        # The goal only restates the limit: aim a bit better than the limit.
        step = abs(limit["value"]) * DEFAULT_ROOM
        target = limit["value"] - step if limit["type"] == "max" else limit["value"] + step
    room = abs(limit["value"] - target)
    shift = OPENING_ANCHOR[personality] * room
    opening = target - shift if limit["type"] == "max" else target + shift
    return max(opening, 0.0) if limit["value"] >= 0 else opening


def _acceptable_so_far(state: NegotiationState, agent: dict[str, Any], incoming: dict[str, Any],
                       limits: dict[str, dict[str, Any]], shared: dict[str, float], progress: float) -> bool:
    """True when the offer sits in the part of the agent's range it is ready to give up by now.

    0 = the agent's opening position, 1 = its hard limit. Early on an agent only takes
    offers in the better half of its range; the window widens as time runs out.
    """
    personality = _personality(agent)
    openings = _constrain_offer(
        {item: _opening(agent, item, limit, personality) for item, limit in limits.items() if item not in shared},
        state,
    )
    allowed = progress
    for item, limit in limits.items():
        if item in shared or not _is_number(incoming.get(item)) or not _is_number(openings.get(item)):
            continue
        span = limit["value"] - float(openings[item])
        if abs(span) < 1e-9:
            continue
        worse = (float(incoming[item]) - float(openings[item])) / span
        if worse > allowed + 1e-9:
            return False
    return True


def _stance(personality: str, progress: float, action: str) -> str:
    if action == "accept":
        return "flexible"
    if progress >= 0.75:
        return "urgent"
    return "firm" if personality == "Aggressive" else "flexible"


def recommend_move(state: NegotiationState, agent: dict[str, Any], max_rounds: int) -> dict[str, Any]:
    """Work out the rule-based move: {"action", "offer", "stance", "notes"}."""
    agent_id = str(agent.get("id", "agent"))
    personality = _personality(agent)
    limits = _limits(agent)
    progress = _progress(state, max_rounds)
    incoming = _last_offer(state, agent_id, mine=False)
    previous = _last_offer(state, agent_id, mine=True)
    notes: list[str] = []

    if not limits:
        offer = dict(previous or incoming or {})
        return {"action": "counter", "offer": offer, "stance": _stance(personality, progress, "counter"),
                "notes": ["Agent has no numeric limits."]}

    # Items every agent limits in the same direction (e.g. both cap total_budget at 100)
    # are shared caps, not something to bargain over: propose the tightest cap.
    others = [a for a in state.agents if str(a.get("id")) != agent_id]
    shared: dict[str, float] = {}
    for item, limit in limits.items():
        other_limits = [_limits(a).get(item) for a in others]
        if other_limits and all(o and o["type"] == limit["type"] for o in other_limits):
            values = [limit["value"]] + [o["value"] for o in other_limits]
            shared[item] = min(values) if limit["type"] == "max" else max(values)

    # Time-based concession from the opening anchor towards the hard limit.
    beta = CONCESSION_BETA[personality]
    candidate: dict[str, float] = {}
    for item, limit in limits.items():
        if item in shared:
            candidate[item] = shared[item]
            continue
        opening = _opening(agent, item, limit, personality)
        candidate[item] = opening + (limit["value"] - opening) * (progress ** (1.0 / beta))
        # Never ask for less than the other side already offers.
        if incoming and _is_number(incoming.get(item)) and _within(float(incoming[item]), limit) \
                and _better_for_me(float(incoming[item]), candidate[item], limit["type"]):
            candidate[item] = float(incoming[item])

    # Harini's counteroffer module, when present, can move the offer further.
    evaluate = _counteroffer_fn()
    module_decision = None
    if evaluate and incoming and set(incoming) == set(limits):
        try:
            module_decision = evaluate(dict(incoming), agent)
        except Exception as exc:  # keep the negotiation running
            logger.warning("Counteroffer evaluation failed for %s: %s", agent_id, exc)
            notes.append(f"Counteroffer module error: {exc}")
    if module_decision and module_decision.get("action") == "counter" and isinstance(module_decision.get("counteroffer"), dict):
        for item, value in module_decision["counteroffer"].items():
            if item in candidate and _is_number(value):
                # Keep whichever is more concessive (closer to the other side).
                if _better_for_me(candidate[item], float(value), limits[item]["type"]):
                    candidate[item] = float(value)
        notes.append("Counteroffer module consulted.")

    # Never go back on a concession already made.
    if previous:
        for item, limit in limits.items():
            if _is_number(previous.get(item)) and _better_for_me(candidate[item], float(previous[item]), limit["type"]):
                candidate[item] = float(previous[item])

    candidate = {
        item: _clamp(v, limits[item])
        for item, v in _constrain_offer(candidate, state).items()
    }

    # Deadlock resolution (Task 4): follow the mediator's step while it is active.
    mediator = _mediator(state)
    if mediator:
        candidate = _apply_mediator(mediator, candidate, incoming, limits, shared)
        notes.append(f"Deadlock resolution active: {mediator['attempt']}.")

    # Accept when the incoming offer is inside the limits and at least as good as the counter.
    if incoming and _all_limit_items(state) <= set(incoming) and all(
        _is_number(incoming[i]) for i in _all_limit_items(state)
    ):
        inside = all(
            _within_all_limits(float(incoming[i]), i, state)
            for i in _all_limit_items(state)
        )
        good_enough = all(
            _better_for_me(float(incoming[i]), candidate[i], limits[i]["type"])
            for i in limits
        )
        module_accepts = bool(module_decision and module_decision.get("action") == "accept")
        if module_accepts and (
            state.round < 2
            or (state.mode == "practice" and len(state.history) < len(state.agents))
            or not _acceptable_so_far(state, agent, incoming, limits, shared, progress)
        ):
            # The module accepts anything that meets its target; when the goal only restates
            # the hard limit, that would mean taking the worst possible deal on turn 2.
            module_accepts = False
            notes.append("Incoming offer is too close to the hard limit this early; holding out.")
        if inside and (good_enough or module_accepts):
            return {"action": "accept", "offer": dict(incoming), "stance": "flexible",
                    "notes": notes + ["Incoming offer meets the current acceptance threshold."]}
        if not inside:
            notes.append("Incoming offer breaks a hard limit.")

    offer = _constrain_offer(
        {item: _tidy(v, limits[item]) for item, v in candidate.items()},
        state,
    )
    if previous:  # rounding must not undo the no-going-back rule
        for item, limit in limits.items():
            if _is_number(previous.get(item)) and _better_for_me(offer[item], float(previous[item]), limit["type"]):
                offer[item] = previous[item]
    stance = _stance(personality, progress, "counter")
    if mediator:
        stance = "urgent" if mediator["attempt"] == "trigger_final_round" else "flexible"
    return {"action": "counter", "offer": offer, "stance": stance, "notes": notes, "shared_items": sorted(shared)}


def _mediator(state: NegotiationState) -> Optional[dict[str, Any]]:
    """The active deadlock-resolution step for this turn, if any."""
    try:
        from backend.deadlock import active_resolution
    except ImportError:
        return None
    try:
        return active_resolution(state)
    except Exception as exc:  # never let the deadlock module stop a turn
        logger.warning("Deadlock module failed: %s", exc)
        return None


def _apply_mediator(mediator: dict[str, Any], candidate: dict[str, float],
                    incoming: Optional[dict[str, Any]], limits: dict[str, dict[str, Any]],
                    shared: dict[str, float]) -> dict[str, float]:
    """Move the planned offer according to the resolution step.

    suggest_compromise  -> offer the mediator's midpoint (only if it is a concession)
    modify_stance       -> close half of the remaining gap to the other side
    trigger_final_round -> make the best final offer allowed by the hard limits
    The result never crosses this agent's hard limits and never asks for less than
    the other side already offers.
    """
    adjusted = dict(candidate)
    for item, limit in limits.items():
        if item in shared or item not in adjusted:
            continue
        current = adjusted[item]
        other = float(incoming[item]) if incoming and _is_number(incoming.get(item)) else None
        attempt = mediator["attempt"]
        if attempt == "suggest_compromise":
            target = mediator.get("compromise_offer", {}).get(item)
            if not _is_number(target):
                continue
            target = float(target)
        elif attempt == "modify_stance":
            if other is None:
                continue
            target = current + (other - current) / 2
        else:  # trigger_final_round
            target = limit["value"]
        target = _clamp(target, limit)
        if other is not None and _within(other, limit) and _better_for_me(other, target, limit["type"]):
            target = other  # the other side already offers more than this
        if _better_for_me(current, target, limit["type"]):
            adjusted[item] = target  # only ever move towards the other side
    return adjusted


def _template_reasoning(agent: dict[str, Any], move: dict[str, Any], incoming: Optional[dict[str, Any]]) -> str:
    name = agent.get("name", "Agent")
    personality = _personality(agent)
    terms = ", ".join(f"{k} {v}" for k, v in move["offer"].items())
    if move["action"] == "accept":
        return f"{name} accepts the offer ({terms}) because it is within its limits and meets its current goal."
    if move["action"] == "reject":
        return f"{name} walks away: the offer on the table breaks its hard limits."
    style = {
        "Aggressive": "holds a strong position and concedes only a little",
        "Collaborative": "moves towards a fair middle ground",
        "Risk-Averse": "makes a reasonable concession to keep the deal alive",
    }[personality]
    opener = "opens with" if not incoming else "counters with"
    if any(str(n).startswith("Deadlock resolution active") for n in move.get("notes", [])):
        return f"{name} {opener} {terms}, following the mediator's step to break the deadlock."
    return f"{name} {opener} {terms}. As a {personality} negotiator it {style}."


# ============================================================================
# 4. Prompt and LLM call
# ============================================================================

def build_prompt(state: NegotiationState, agent: dict[str, Any], move: dict[str, Any],
                 max_rounds: int, tactical_note: str = "") -> list[dict[str, str]]:
    """Chat messages for this agent's turn."""
    agent_id = str(agent.get("id", "agent"))
    personality = _personality(agent)
    profile = _personality_profiles().get(personality, {})
    limits = _limits(agent)
    previous = _last_offer(state, agent_id, mine=True)
    incoming = _last_offer(state, agent_id, mine=False)
    mediator = _mediator(state)

    limit_lines = [
        f"- {item}: {'at most' if l['type'] == 'max' else 'at least'} {l['value']:g} {l['unit']}".rstrip()
        for item, l in limits.items()
    ]
    ranges = []
    for item, l in limits.items():
        start = previous.get(item) if previous and _is_number(previous.get(item)) else move["offer"].get(item)
        if _is_number(start):
            low, high = sorted((float(start), l["value"]))
            ranges.append(f"- {item}: between {low:g} and {high:g}")

    names = {str(a.get("id")): a.get("name", a.get("id")) for a in state.agents}
    history_lines = [
        f"Round {t.get('round')} - {names.get(str(t.get('agent_id')), t.get('agent_id'))}: "
        f"{str(t.get('action', '')).upper()} {json.dumps(t.get('offer', {}))} "
        f"[{t.get('stance', '')}] \"{t.get('reasoning', '')}\""
        for t in state.history
    ] or ["(no moves yet - you make the opening offer)"]

    system = "\n".join([
        f"You are {agent.get('name', agent_id)}, the {agent.get('role', 'negotiator')} in a negotiation.",
        f"Role: {agent.get('role_description', '')}",
        f"Goal: {agent.get('goal', '')}",
        "Constraints:",
        *[f"- {c}" for c in (agent.get("constraints") or [])],
        "Hard limits (never cross these):",
        *limit_lines,
        "",
        f"Personality: {personality}. {profile.get('description', '')}",
        f"Opening stance: {profile.get('opening_stance', '')}",
        f"Concession style: {profile.get('concession_style', '')}",
        f"Risk attitude: {profile.get('risk_attitude', '')}",
        f"Example of how you talk: \"{profile.get('example_phrase', '')}\"",
        "",
        "Rules:",
        "- Choose one action: accept (agree to the other side's latest offer), counter (make a new offer) or reject (walk away for good).",
        "- Do NOT accept an offer merely because it is inside your hard limits when better terms can still be negotiated, and do NOT accept in the opening round—bargain naturally across multiple rounds.",
        *(
            ["- In these early rounds, keep negotiating with a counteroffer unless the strategy advisor recommends accept."]
            if state.round < 2
            else []
        ),
        *(
            [
                "- You are negotiating with a human in Practice Mode. Read and respond directly to their message and reasoning in context.",
                "- Only choose accept when your strategy advisor recommends accept. When your strategy advisor recommends counter, respond with counter and a constructive counteroffer.",
            ]
            if state.mode == "practice"
            else [
                "- Only accept an offer that is inside your hard limits.",
            ]
        ),
        *(
            ["- As an Aggressive negotiator in the early rounds (before mediation), hold firm at your strategy advisor's counteroffer rather than making premature concessions or accepting early."]
            if personality == "Aggressive" and not mediator and state.round < 4 and move["action"] == "counter"
            else []
        ),
        "- Only reject if the other side's offer breaks your hard limits and you are giving up.",
        "- When you counter, offer a value for every item inside your allowed range, vary your pacing naturally, and never go back on an earlier concession.",
        "- stance is one of: firm, flexible, urgent.",
        "- reasoning: 1-3 sentences, first person, in character, explaining your move to the other side. Do not reveal your hard limits.",
        "Reply with JSON only, in this shape:",
        '{"action": "accept|counter|reject", "offer": {"item": number}, "reasoning": "...", "stance": "firm|flexible|urgent"}',
    ])

    user = "\n".join([
        f"Scenario: {state.scenario_id}. This is turn {state.round + 1} of {max_rounds}.",
        "Negotiation so far:",
        *history_lines,
        "",
        f"The other side's latest offer: {json.dumps(incoming) if incoming else 'none yet'}",
        f"Your previous offer: {json.dumps(previous) if previous else 'none yet'}",
        *([f"Mediator: {mediator['message']}"] if mediator else []),
        f"Your strategy advisor baseline: {move['action']} {json.dumps(move['offer'])} (stance: {move['stance']}).",
        *([f"Tactical style for this turn: {tactical_note}"] if tactical_note else []),
        "If you counter, vary naturally inside this allowed range:",
        *(ranges or ["- (no numeric items)"]),
        "Make your move now.",
    ])
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def _call_llm(messages: list[dict[str, str]], settings: dict[str, Any]) -> str:
    """Send the chat messages to an OpenAI-compatible API and return the reply text."""
    import httpx

    body = {
        "model": settings["model"],
        "messages": messages,
        "temperature": settings["temperature"],
        # Reasoning models (e.g. gpt-oss) spend tokens thinking before they answer.
        "max_tokens": settings.get("max_tokens", 1500),
        "response_format": {"type": "json_object"},
    }
    if "gpt-oss" in settings["model"]:
        body["reasoning_effort"] = "low"  # faster replies; the move itself is simple
    response = httpx.post(
        f"{settings['base_url']}/chat/completions",
        headers={"Authorization": f"Bearer {settings['api_key']}", "Content-Type": "application/json"},
        json=body,
        timeout=settings["timeout"],
    )
    if response.status_code >= 400:
        # Show the provider's own message (e.g. model_not_found) in the log, never the key.
        logger.warning("LLM API error %s: %s", response.status_code, response.text[:300])
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"]


def _wait_if_rate_limited(exc: Exception) -> None:
    """On HTTP 429 (free-tier rate limit) wait briefly before the retry."""
    import time

    response = getattr(exc, "response", None)
    if response is None or getattr(response, "status_code", None) != 429:
        return
    try:
        delay = float(response.headers.get("retry-after", "2"))
    except (TypeError, ValueError):
        delay = 2.0
    time.sleep(min(max(delay, 0.5), 5.0))


def parse_llm_reply(text: str) -> dict[str, Any]:
    """Pull the JSON object out of the reply (handles ```json fences and extra text)."""
    if not isinstance(text, str):
        raise ValueError("LLM reply is not text.")
    cleaned = re.sub(r"```(?:json)?", "", text).strip()
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("No JSON object in the LLM reply.")
    data = json.loads(cleaned[start:end + 1])
    if not isinstance(data, dict):
        raise ValueError("LLM reply JSON is not an object.")
    return data


# ============================================================================
# 5. Guardrails
# ============================================================================

def apply_guardrails(reply: dict[str, Any], state: NegotiationState, agent: dict[str, Any],
                     move: dict[str, Any]) -> dict[str, Any]:
    """Turn the LLM reply into a move that follows every negotiation rule."""
    agent_id = str(agent.get("id", "agent"))
    limits = _limits(agent)
    incoming = _last_offer(state, agent_id, mine=False)
    previous = _last_offer(state, agent_id, mine=True)

    action = str(reply.get("action", "")).strip().lower()
    stance = str(reply.get("stance", "")).strip().lower()
    reasoning = str(reply.get("reasoning", "")).strip()
    if stance not in STANCES:
        stance = move["stance"]

    incoming_items = _all_limit_items(state)
    incoming_ok = bool(incoming) and incoming_items <= set(incoming or {}) and all(
        _is_number(incoming[i]) and _within_all_limits(float(incoming[i]), i, state)
        for i in incoming_items
    )

    mediator = _mediator(state)
    hold_aggressive = (
        _personality(agent) == "Aggressive"
        and not mediator
        and state.round < 4
        and move["action"] == "counter"
    )

    if action == "accept":
        early_round_block = state.round < 2 and move["action"] != "accept"
        practice_block = state.mode == "practice" and move["action"] != "accept"
        if incoming_ok and not early_round_block and not practice_block and not hold_aggressive:
            return {"action": "accept", "offer": dict(incoming), "stance": stance, "reasoning": reasoning}
        if incoming_ok and (early_round_block or practice_block or hold_aggressive):
            return {
                "action": "counter",
                "offer": dict(move["offer"]),
                "stance": move["stance"],
                "reasoning": _template_reasoning(agent, move, incoming),
            }
        action = "counter"  # nothing acceptable on the table

    # A deadlock resolution is active: the LLM may not do less than the mediator's step.
    if mediator and move["action"] == "accept" and incoming_ok:
        note = "Accepted to resolve the deadlock, as the mediator advised."
        return {"action": "accept", "offer": dict(incoming), "stance": move["stance"],
                "reasoning": f"{reasoning} {note}".strip()}
    if action == "reject":
        if incoming and not incoming_ok:
            return {"action": "reject", "offer": dict(incoming), "stance": stance, "reasoning": reasoning}
        action = "counter"  # walking away from a valid offer is not allowed
    if action != "counter":
        action = move["action"]
        if action == "accept":
            return {"action": "accept", "offer": dict(move["offer"]), "stance": stance, "reasoning": reasoning}

    raw_offer = reply.get("offer") if isinstance(reply.get("offer"), dict) else {}
    offer: dict[str, Any] = {}
    for item, limit in limits.items():
        value = raw_offer.get(item)
        value = float(value) if _is_number(value) else float(move["offer"].get(item, limit["value"]))
        value = _clamp(value, limit)
        if incoming and _is_number(incoming.get(item)) and _within(float(incoming[item]), limit) \
                and _better_for_me(float(incoming[item]), value, limit["type"]):
            value = float(incoming[item])
        if previous and _is_number(previous.get(item)) and _better_for_me(value, float(previous[item]), limit["type"]):
            value = float(previous[item])
        offer[item] = _tidy(value, limit)
        if previous and _is_number(previous.get(item)) and _better_for_me(offer[item], float(previous[item]), limit["type"]):
            offer[item] = previous[item]
    if not limits:
        offer = dict(move["offer"])
    if hold_aggressive and limits:
        offer, stance = dict(move["offer"]), move["stance"]
    if mediator and move["action"] == "counter":
        offer, stance = _enforce_mediator(offer, move, limits), move["stance"]
    offer = _constrain_offer(offer, state)
    if state.round >= 2 and incoming_ok and limits and all(
        _better_for_me(float(incoming[i]), float(offer[i]), limits[i]["type"])
        for i in limits
        if _is_number(offer.get(i))
    ):
        return {"action": "accept", "offer": dict(incoming), "stance": "flexible", "reasoning": reasoning}
    return {"action": "counter", "offer": offer, "stance": stance, "reasoning": reasoning}


def _enforce_mediator(offer: dict[str, Any], move: dict[str, Any],
                      limits: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Raise each item to at least the concession the strategy recommended."""
    shared = set(move.get("shared_items") or [])
    enforced = dict(offer)
    for item, limit in limits.items():
        target = move["offer"].get(item)
        if item in shared or not _is_number(target) or not _is_number(enforced.get(item)):
            continue
        if _better_for_me(float(enforced[item]), float(target), limit["type"]):
            enforced[item] = target  # LLM conceded less than the mediator's step
    return enforced


# ============================================================================
# 6. The engine
# ============================================================================

def _scenario_max_rounds(scenario_id: str) -> int:
    try:
        from backend.scenario_loader import load_scenario
        return int(load_scenario(scenario_id).get("max_rounds", DEFAULT_MAX_ROUNDS))
    except Exception:
        return DEFAULT_MAX_ROUNDS


def make_agent_engine(max_rounds: Optional[int] = None, use_llm: Optional[bool] = None
                      ) -> Callable[[NegotiationState, dict[str, Any]], Turn]:
    """Create an engine for orchestrator.run_loop().

    Args:
        max_rounds: the negotiation's round limit (orchestrator.max_rounds), used for time pressure.
        use_llm: force the LLM on/off. None means: use it when an API key is configured.
    """

    stats = {"llm_turns": 0, "rule_turns": 0}
    rng = random.Random()
    tactical_styles = (
        "Hold firm and negotiate in small, careful steps.",
        "Probe for better terms with a slightly bolder counteroffer within your allowed range.",
        "Make a measured concession while pushing back on unfavorable terms.",
        "Keep the dialogue dynamic—test the other side's flexibility before settling.",
    )

    def engine(state: NegotiationState, agent: dict[str, Any]) -> Turn:
        rounds = max_rounds or _scenario_max_rounds(state.scenario_id)
        agent_id = str(agent.get("id", "agent"))
        incoming = _last_offer(state, agent_id, mine=False)
        move = recommend_move(state, agent, rounds)

        final: Optional[dict[str, Any]] = None
        settings = get_llm_settings()
        llm_on = settings["enabled"] if use_llm is None else (use_llm and bool(settings["api_key"]))
        if llm_on:
            tactical_note = rng.choice(tactical_styles)
            call_settings = {
                **settings,
                "temperature": max(float(settings.get("temperature", 0.4)), rng.uniform(0.65, 0.9)),
            }
            messages = build_prompt(state, agent, move, rounds, tactical_note=tactical_note)
            for attempt in range(2):
                try:
                    reply = parse_llm_reply(_call_llm(messages, call_settings))
                    final = apply_guardrails(reply, state, agent, move)
                    break
                except Exception as exc:
                    logger.warning("LLM turn failed (attempt %d) for %s: %s", attempt + 1, agent_id, exc)
                    if attempt == 0:
                        _wait_if_rate_limited(exc)

        stats["llm_turns" if final is not None else "rule_turns"] += 1
        if final is None:
            final = {"action": move["action"], "offer": move["offer"], "stance": move["stance"],
                     "reasoning": _template_reasoning(agent, move, incoming)}
        if not final.get("reasoning"):
            final["reasoning"] = _template_reasoning(agent, final, incoming)

        return Turn(
            agent_id=agent_id,
            round=state.round + 1,
            action=final["action"],
            offer=dict(final["offer"]),
            reasoning=final["reasoning"],
            stance=final["stance"],
        )

    engine.stats = stats  # type: ignore[attr-defined]
    return engine


def engine_mode(engine: Callable[..., Any]) -> str:
    """'llm', 'rule-based' or 'mixed', from the turns an engine actually played."""
    stats = getattr(engine, "stats", None) or {}
    llm, rules = stats.get("llm_turns", 0), stats.get("rule_turns", 0)
    if llm and rules:
        return "mixed"
    return "llm" if llm else "rule-based"


def my_agent_engine(state: NegotiationState, agent: dict[str, Any]) -> Turn:
    """Engine with the contract agreed in the team: (state, agent) -> Turn."""
    return make_agent_engine()(state, agent)


if __name__ == "__main__":
    from backend.orchestrator import NegotiationOrchestrator
    from backend.scenario_loader import build_negotiation_config

    logging.basicConfig(level=logging.INFO)
    print("Engine:", engine_status())
    for scenario_id in ("vendor_pricing", "job_offer", "project_budget_allocation"):
        config = build_negotiation_config(scenario_id)
        orch = NegotiationOrchestrator(config)
        final_state = orch.run_loop(make_agent_engine(orch.max_rounds))
        print(f"\n=== {config['title']} -> {final_state.status.upper()} after {final_state.round} turns")
        for t in final_state.history:
            print(f"  R{t['round']:>2} {t['agent_id']:<16} {t['action']:<7} {json.dumps(t['offer'])}  [{t['stance']}]  {t['reasoning']}")
