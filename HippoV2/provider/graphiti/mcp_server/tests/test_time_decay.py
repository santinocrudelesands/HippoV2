from datetime import datetime, timedelta, timezone

from graphiti_core.edges import EntityEdge

from utils.time_decay import (
    graphiti_relevance_for_rank,
    initial_memory_attributes,
    is_hard_excluded,
    normalize_memory_type,
    retention_for_edge,
    score_edge,
)
from utils.time_decay_policy import load_time_decay_policy


def edge(**kwargs):
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    return EntityEdge(
        uuid='edge-a',
        name='relates_to',
        fact='A fact.',
        group_id='group-a',
        source_node_uuid='source-a',
        target_node_uuid='target-a',
        created_at=kwargs.pop('created_at', now),
        **kwargs,
    )


def test_normalize_memory_type_maps_legacy_hippo_types():
    assert normalize_memory_type('temporary') == 'temporary_tool_output'
    assert normalize_memory_type('user_profile') == 'preference'
    assert normalize_memory_type('nonsense') == 'entity_fact'


def test_initial_memory_attributes_are_deterministic():
    assert initial_memory_attributes('user_profile') == {
        'memory_type': 'preference',
        'retrieval_count': 0,
    }


def test_retention_uses_plateau_and_floor():
    now = datetime(2026, 1, 31, tzinfo=timezone.utc)
    fact = edge(
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        attributes={'memory_type': 'decision'},
    )

    assert retention_for_edge(fact, now) == 1.0


def test_retention_ignores_legacy_successful_use_metadata():
    now = datetime(2026, 1, 31, tzinfo=timezone.utc)
    unused = edge(
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        attributes={'memory_type': 'session'},
    )
    reinforced = edge(
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        attributes={
            'memory_type': 'session',
            'successful_use_count': 3,
            'last_successful_use_at': '2026-01-30T00:00:00+00:00',
        },
    )

    assert retention_for_edge(reinforced, now) == retention_for_edge(unused, now)


def test_hard_exclusion_filters_invalid_expired_future_and_superseded_edges():
    now = datetime(2026, 1, 31, tzinfo=timezone.utc)

    assert is_hard_excluded(edge(expired_at=now - timedelta(seconds=1)), now)
    assert is_hard_excluded(edge(invalid_at=now - timedelta(seconds=1)), now)
    assert is_hard_excluded(edge(valid_at=now + timedelta(seconds=1)), now)
    assert is_hard_excluded(edge(attributes={'superseded_by': 'edge-b'}), now)
    assert not is_hard_excluded(edge(valid_at=now - timedelta(seconds=1)), now)


def test_graphiti_relevance_for_rank_is_order_based():
    assert graphiti_relevance_for_rank(0, 5) == 1.0
    assert graphiti_relevance_for_rank(4, 5) == 0.19999999999999996


def test_retention_uses_deterministic_decay_anchor_not_llm_extracted_valid_at():
    now = datetime(2026, 1, 31, tzinfo=timezone.utc)
    attributes = {
        'memory_type': 'entity_fact',
        'decay_anchor_at': '2026-01-01T00:00:00+00:00',
    }
    early_valid_at = edge(valid_at=datetime(2026, 1, 2, tzinfo=timezone.utc), attributes=attributes)
    late_valid_at = edge(valid_at=datetime(2026, 1, 30, tzinfo=timezone.utc), attributes=attributes)

    assert retention_for_edge(early_valid_at, now) == retention_for_edge(late_valid_at, now)


def test_score_edge_exposes_deterministic_components():
    now = datetime(2026, 1, 31, tzinfo=timezone.utc)
    fact = edge(attributes={
        'memory_type': 'procedure',
        'decay_anchor_at': '2026-01-01T00:00:00+00:00',
    })

    score = score_edge(fact, original_rank=1, candidate_count=4, now=now, policy=load_time_decay_policy())

    assert score.policy_version == '1'
    assert score.original_rank == 1
    assert score.graphiti_relevance == 0.75
    assert 0 <= score.final_score <= 1
