"""Strict, versioned configuration for deterministic Graphiti time decay."""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

EXPECTED_MEMORY_TYPES = {
    'session', 'temporary_tool_output', 'bug_hypothesis', 'procedure',
    'project_config', 'entity_fact', 'bug_root_cause', 'decision', 'preference',
}


class MemoryTypeDecayPolicy(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True, strict=True)

    strength_days: float = Field(gt=0)
    plateau_days: float = Field(ge=0)
    floor: float = Field(ge=0, le=1)

    @field_validator('strength_days', 'plateau_days', 'floor')
    @classmethod
    def finite_numbers(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError('value must be finite')
        return value


class TimeDecayPolicy(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True, strict=True)

    policy_version: str = Field(min_length=1)
    overfetch_multiplier: int = Field(ge=1)
    relevance_formula: Literal['linear_rank_percentile']
    memory_types: dict[str, MemoryTypeDecayPolicy]

    @model_validator(mode='after')
    def exact_memory_types(self) -> TimeDecayPolicy:
        actual = set(self.memory_types)
        if actual != EXPECTED_MEMORY_TYPES:
            missing = sorted(EXPECTED_MEMORY_TYPES - actual)
            unknown = sorted(actual - EXPECTED_MEMORY_TYPES)
            raise ValueError(f'memory_types mismatch; missing={missing}, unknown={unknown}')
        return self


def default_policy_path() -> Path:
    return Path(__file__).resolve().parents[2] / 'config' / 'time_decay_policy.json'


def load_time_decay_policy(path: str | Path | None = None) -> TimeDecayPolicy:
    configured = path or os.getenv('GRAPHITI_TIME_DECAY_POLICY_PATH') or default_policy_path()
    policy_path = Path(configured).expanduser().resolve()
    try:
        raw = json.loads(policy_path.read_text(encoding='utf8'))
        return TimeDecayPolicy.model_validate(raw)
    except Exception as error:
        raise ValueError(f'Invalid Graphiti time-decay policy at {policy_path}: {error}') from error
