"""Deterministic, policy-driven time decay for Graphiti facts."""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Literal

from graphiti_core.edges import EntityEdge

from utils.time_decay_policy import TimeDecayPolicy, load_time_decay_policy

MemoryType = Literal[
    'session',
    'temporary_tool_output',
    'bug_hypothesis',
    'procedure',
    'project_config',
    'entity_fact',
    'bug_root_cause',
    'decision',
    'preference',
]

MEMORY_TYPES: set[str] = {
    'session', 'temporary_tool_output', 'bug_hypothesis', 'procedure',
    'project_config', 'entity_fact', 'bug_root_cause', 'decision', 'preference',
}
DEFAULT_MEMORY_TYPE: MemoryType = 'entity_fact'
DEFAULT_POLICY = load_time_decay_policy()

# Compatibility exports for callers/tests while policy access migrates to JSON.
BASE_STRENGTH_DAYS: dict[MemoryType, float] = {
    name: entry.strength_days for name, entry in DEFAULT_POLICY.memory_types.items()  # type: ignore[misc]
}
PLATEAU_DAYS: dict[MemoryType, float] = {
    name: entry.plateau_days for name, entry in DEFAULT_POLICY.memory_types.items()  # type: ignore[misc]
}
RETENTION_FLOOR: dict[MemoryType, float] = {
    name: entry.floor for name, entry in DEFAULT_POLICY.memory_types.items()  # type: ignore[misc]
}


@dataclass(frozen=True)
class GraphitiScoreComponents:
    policy_version: str
    memory_type: MemoryType
    age_anchor: str
    age_days: float
    effective_age_days: float
    strength_days: float
    graphiti_relevance: float
    retention: float
    final_score: float
    original_rank: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def normalize_memory_type(memory_type: str | None) -> MemoryType:
    if memory_type == 'temporary':
        return 'temporary_tool_output'
    if memory_type == 'user_profile':
        return 'preference'
    if memory_type in MEMORY_TYPES:
        return memory_type  # type: ignore[return-value]
    return DEFAULT_MEMORY_TYPE


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def coerce_aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def parse_datetime_attribute(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return coerce_aware(value)
    if isinstance(value, str) and value.strip():
        try:
            return coerce_aware(datetime.fromisoformat(value.replace('Z', '+00:00')))
        except ValueError:
            return None
    return None


def numeric_attribute(value: Any, default: float = 0) -> float:
    if isinstance(value, bool):
        return default
    if isinstance(value, int | float):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value)
        except ValueError:
            return default
    return default


def is_hard_excluded(edge: EntityEdge, now: datetime) -> bool:
    current_time = coerce_aware(now)
    attributes = edge.attributes or {}
    expired_at = coerce_aware(edge.expired_at) if edge.expired_at else None
    invalid_at = coerce_aware(edge.invalid_at) if edge.invalid_at else None
    valid_at = coerce_aware(edge.valid_at) if edge.valid_at else None
    return bool(
        (expired_at and expired_at <= current_time)
        or (invalid_at and invalid_at <= current_time)
        or (valid_at and valid_at > current_time)
        or attributes.get('superseded_by')
    )


def retention_components(
    edge: EntityEdge,
    now: datetime,
    policy: TimeDecayPolicy = DEFAULT_POLICY,
) -> tuple[MemoryType, datetime, float, float, float, float]:
    attributes = edge.attributes or {}
    memory_type = normalize_memory_type(attributes.get('memory_type'))
    decay_anchor_at = parse_datetime_attribute(attributes.get('decay_anchor_at'))
    # edge.valid_at may be LLM-extracted by Graphiti and is deliberately excluded.
    age_anchor = decay_anchor_at or coerce_aware(edge.created_at)
    age_days = max(0.0, (coerce_aware(now) - age_anchor).total_seconds() / 86400)
    type_policy = policy.memory_types[memory_type]
    effective_age_days = max(0.0, age_days - type_policy.plateau_days)
    strength_days = type_policy.strength_days
    raw_retention = math.exp(-effective_age_days / strength_days)
    retention = type_policy.floor + (1 - type_policy.floor) * raw_retention
    return memory_type, age_anchor, age_days, effective_age_days, strength_days, retention


def retention_for_edge(
    edge: EntityEdge,
    now: datetime,
    policy: TimeDecayPolicy = DEFAULT_POLICY,
) -> float:
    return retention_components(edge, now, policy)[-1]


def initial_memory_attributes(
    memory_type: str | None,
    decay_anchor_at: datetime | str | None = None,
) -> dict[str, Any]:
    anchor = parse_datetime_attribute(decay_anchor_at)
    return {
        'memory_type': normalize_memory_type(memory_type),
        'retrieval_count': 0,
        **({'decay_anchor_at': anchor.isoformat()} if anchor else {}),
    }


def graphiti_relevance_for_rank(rank: int, total: int) -> float:
    if total <= 1:
        return 1.0
    return 1.0 - (rank / total)


def score_edge(
    edge: EntityEdge,
    original_rank: int,
    candidate_count: int,
    now: datetime,
    policy: TimeDecayPolicy = DEFAULT_POLICY,
) -> GraphitiScoreComponents:
    memory_type, anchor, age, effective_age, strength, retention = retention_components(
        edge, now, policy
    )
    relevance = graphiti_relevance_for_rank(original_rank, candidate_count)
    return GraphitiScoreComponents(
        policy_version=policy.policy_version,
        memory_type=memory_type,
        age_anchor=anchor.isoformat(),
        age_days=age,
        effective_age_days=effective_age,
        strength_days=strength,
        graphiti_relevance=relevance,
        retention=retention,
        final_score=relevance * retention,
        original_rank=original_rank,
    )
