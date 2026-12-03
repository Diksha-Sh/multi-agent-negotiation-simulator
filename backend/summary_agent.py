"""Post-Interaction Summary Agent (Milestone 4).

Generates comprehensive post-negotiation analysis:
1. Executive session summary and agreement recap.
2. Game-theoretic Resolution Quality Score (0-100) with multidimensional breakdown.
3. Sentiment journey timeline tracing emotional/tactical stance across rounds.
4. Personalized recommendations and coaching feedback (strengths, weaknesses, suggestions).
"""

from __future__ import annotations

import math
from typing import Any, Optional

from backend.analytics import value_shares
from backend.scoring_engine import _get_item_bounds, score_negotiation
from backend.sentiment_agent import (
    analyze_sentiment_trajectory,
    generate_coaching_recommendations,
)


def _is_num(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def _compute_agent_performance(
    config: dict[str, Any],
    history: list[dict[str, Any]],
    status: str,
    final_offer: dict[str, Any],
    recommendations: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    """Compute per-agent objective satisfaction (0-100) and ZOPA share metrics."""
    bounds = _get_item_bounds(config)
    shares = value_shares({"config": config, "history": history, "status": status}) or {}
    performance: dict[str, dict[str, Any]] = {}

    for agent in config.get("agents", []):
        agent_id = str(agent.get("id", "agent"))
        rec = recommendations.get(agent_id, {})
        item_scores: list[float] = []

        if status == "accepted" and final_offer:
            for lim in agent.get("limits", []):
                item = lim.get("item")
                val = final_offer.get(item)
                bound = lim.get("value")
                lim_type = str(lim.get("type", "")).lower()
                if not item or not _is_num(val) or not _is_num(bound):
                    continue
                f_val, f_bound = float(val), float(bound)
                if (lim_type == "max" and f_val > f_bound) or (lim_type == "min" and f_val < f_bound):
                    item_scores.append(0.0)
                    continue

                item_bounds = bounds.get(item, {})
                lower = item_bounds.get("min", f_bound)
                upper = item_bounds.get("max", f_bound)
                span = abs(upper - lower)
                if span <= 1e-9:
                    item_scores.append(100.0)
                elif lim_type == "max":
                    gain = (upper - f_val) / span
                    item_scores.append(round(min(100.0, max(40.0, 40.0 + gain * 60.0)), 1))
                else:
                    gain = (f_val - lower) / span
                    item_scores.append(round(min(100.0, max(40.0, 40.0 + gain * 60.0)), 1))

            satisfaction = round(sum(item_scores) / len(item_scores), 1) if item_scores else 75.0
        else:
            satisfaction = 20.0 if status == "deadlock" else 10.0

        share = shares.get(agent_id)
        performance[agent_id] = {
            "agent_id": agent_id,
            "name": agent.get("name") or agent_id,
            "personality": agent.get("personality") or agent.get("default_personality") or "Collaborative",
            "is_human": bool(rec.get("is_human")),
            "objective_satisfaction": satisfaction,
            "zopa_share_pct": round(float(share) * 100, 1) if _is_num(share) else None,
            "concession_rate": rec.get("concession_rate", 0.0),
            "boundary_discipline": rec.get("boundary_discipline", 100.0),
        }

    return performance


def _compute_resolution_score(
    config: dict[str, Any],
    history: list[dict[str, Any]],
    status: str,
    deadlock_event: Optional[dict[str, Any]],
) -> dict[str, Any]:
    """Calculate the resolution quality score using the scoring engine."""
    return score_negotiation(config, history, status, deadlock_event)


def generate_post_interaction_summary(
    config: dict[str, Any],
    history: list[dict[str, Any]],
    status: str,
    winner: Optional[str] = None,
    deadlock_event: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Compile comprehensive post-interaction analysis for completed negotiation."""
    scenario_title = config.get("title") or config.get("scenario_id", "Negotiation")
    total_turns = len(history)
    rounds_taken = math.ceil(total_turns / max(1, len(config.get("agents", [1, 2])))) if history else 0
    final_offer = history[-1].get("offer", {}) if history else {}

    # Executive narrative recap
    if status == "accepted":
        accepting_turn = history[-1] if history else {}
        acceptor_id = accepting_turn.get("agent_id", "Participant")
        terms_str = ", ".join(f"{k}: {v}" for k, v in final_offer.items())
        narrative = (
            f"The negotiation concluded successfully in Round {rounds_taken} with a mutual agreement. "
            f"Terms accepted ({terms_str}) by {acceptor_id}. Both stakeholders reached consensus inside the feasible ZOPA corridor."
        )
    elif status == "deadlock":
        trigger = deadlock_event.get("type", "impasse") if deadlock_event else "persistent stance rigidity"
        narrative = (
            f"The negotiation reached a formal deadlock in Round {rounds_taken} triggered by {trigger}. "
            f"Neither party conceded sufficient margin to converge on a mutual settlement within allocated rounds."
        )
    else:
        narrative = f"The negotiation concluded with status '{status}' after {rounds_taken} rounds."

    resolution_score = _compute_resolution_score(
        config, history, status, deadlock_event
    )
    sentiment_timeline = analyze_sentiment_trajectory(
        state={"config": config, "history": history, "deadlock_event": deadlock_event},
        config=config,
        history=history,
    )
    recommendations = generate_coaching_recommendations(
        config=config,
        history=history,
        status=status,
        resolution_score=resolution_score,
        deadlock_event=deadlock_event,
    )
    agent_performance = _compute_agent_performance(
        config=config,
        history=history,
        status=status,
        final_offer=final_offer,
        recommendations=recommendations,
    )

    return {
        "scenario_title": scenario_title,
        "status": status,
        "rounds_completed": rounds_taken,
        "total_turns": total_turns,
        "final_agreement": final_offer if status == "accepted" else None,
        "executive_summary": narrative,
        "resolution_quality": resolution_score,
        "agent_performance": agent_performance,
        "sentiment_journey": sentiment_timeline,
        "personalized_recommendations": recommendations,
        "deadlock_summary": deadlock_event,
    }
