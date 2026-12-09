from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from graphiti_core.edges import EntityEdge

import graphiti_mcp_server as server

NOW = datetime(2026, 2, 1, tzinfo=timezone.utc)


def make_edge(uuid: str, *, anchor: datetime, attributes=None, valid_at=None, invalid_at=None):
    return EntityEdge(
        uuid=uuid,
        name='relates_to',
        fact=f'fact {uuid}',
        group_id='group-a',
        source_node_uuid=f'source-{uuid}',
        target_node_uuid=f'target-{uuid}',
        created_at=anchor,
        valid_at=valid_at,
        invalid_at=invalid_at,
        attributes={
            'memory_type': 'session',
            'decay_anchor_at': anchor.isoformat(),
            **(attributes or {}),
        },
    )


def install_search(monkeypatch, edges):
    client = SimpleNamespace(search=AsyncMock(return_value=edges))
    service = SimpleNamespace(get_client=AsyncMock(return_value=client))
    monkeypatch.setattr(server, 'graphiti_service', service)
    monkeypatch.setattr(
        server,
        'config',
        SimpleNamespace(graphiti=SimpleNamespace(group_id='group-a')),
        raising=False,
    )
    monkeypatch.setattr(server, 'now_utc', lambda: NOW)
    save = AsyncMock()
    monkeypatch.setattr(server, 'save_edge_attributes', save)
    return client, save


@pytest.mark.asyncio
async def test_current_mode_sorts_by_final_score_before_truncation(monkeypatch):
    stale_first = make_edge('edge-a', anchor=NOW - timedelta(days=30))
    fresh_second = make_edge('edge-b', anchor=NOW)
    _client, _save = install_search(monkeypatch, [stale_first, fresh_second])

    result = await server.search_memory_facts(query='fact', max_facts=1)

    assert [fact['uuid'] for fact in result['facts']] == ['edge-b']


@pytest.mark.asyncio
async def test_current_mode_filters_invalid_facts_before_rank_scoring(monkeypatch):
    invalid_first = make_edge(
        'edge-a',
        anchor=NOW,
        invalid_at=NOW - timedelta(seconds=1),
    )
    eligible_second = make_edge('edge-b', anchor=NOW)
    install_search(monkeypatch, [invalid_first, eligible_second])

    result = await server.search_memory_facts(query='fact', max_facts=2)

    assert [fact['uuid'] for fact in result['facts']] == ['edge-b']
    assert result['facts'][0]['score_details']['graphiti_relevance'] == 1.0
    assert result['facts'][0]['score_details']['original_rank'] == 0


@pytest.mark.asyncio
async def test_search_overfetches_using_loaded_policy_multiplier(monkeypatch):
    client, _save = install_search(monkeypatch, [])
    custom_policy = server.TIME_DECAY_POLICY.model_copy(update={'overfetch_multiplier': 5})
    monkeypatch.setattr(server, 'TIME_DECAY_POLICY', custom_policy)

    await server.search_memory_facts(query='fact', max_facts=4)

    assert client.search.await_args.kwargs['num_results'] == 20


@pytest.mark.asyncio
async def test_current_mode_uses_uuid_as_final_stable_tie_break(monkeypatch):
    edge_b = make_edge('edge-b', anchor=NOW)
    edge_a = make_edge('edge-a', anchor=NOW)
    install_search(monkeypatch, [edge_b, edge_a])

    tied = {
        'policy_version': '1',
        'memory_type': 'session',
        'age_anchor': NOW.isoformat(),
        'age_days': 0.0,
        'effective_age_days': 0.0,
        'strength_days': 1.0,
        'graphiti_relevance': 1.0,
        'retention': 1.0,
        'final_score': 1.0,
        'original_rank': 0,
    }
    monkeypatch.setattr(
        server,
        'score_edge',
        lambda *_args, **_kwargs: SimpleNamespace(to_dict=lambda: dict(tied)),
    )

    result = await server.search_memory_facts(query='fact', max_facts=2)

    assert [fact['uuid'] for fact in result['facts']] == ['edge-a', 'edge-b']


@pytest.mark.asyncio
async def test_historical_mode_preserves_graphiti_order_without_exclusions_or_decay(monkeypatch):
    invalid_first = make_edge(
        'edge-a',
        anchor=NOW - timedelta(days=100),
        invalid_at=NOW - timedelta(days=1),
    )
    fresh_second = make_edge('edge-b', anchor=NOW)
    install_search(monkeypatch, [invalid_first, fresh_second])

    result = await server.search_memory_facts(
        query='fact', max_facts=2, temporal_mode='historical'
    )

    assert [fact['uuid'] for fact in result['facts']] == ['edge-a', 'edge-b']
    assert [fact['score_details']['retention'] for fact in result['facts']] == [1.0, 1.0]
    assert all(
        fact['score_details']['temporal_mode'] == 'historical'
        for fact in result['facts']
    )


@pytest.mark.asyncio
async def test_current_mode_persists_and_returns_score_components_for_returned_facts_only(
    monkeypatch,
):
    stale_first = make_edge('edge-a', anchor=NOW - timedelta(days=30))
    fresh_second = make_edge('edge-b', anchor=NOW)
    _client, save = install_search(monkeypatch, [stale_first, fresh_second])

    result = await server.search_memory_facts(query='fact', max_facts=1)

    assert save.await_count == 1
    persisted_edge = save.await_args.args[0]
    details = result['facts'][0]['score_details']
    assert persisted_edge.uuid == result['facts'][0]['uuid']
    assert persisted_edge.attributes['policy_version'] == details['policy_version'] == '1'
    assert persisted_edge.attributes['final_score'] == details['final_score']
    assert set(details) == {
        'policy_version',
        'memory_type',
        'age_anchor',
        'age_days',
        'effective_age_days',
        'strength_days',
        'graphiti_relevance',
        'retention',
        'final_score',
        'original_rank',
        'temporal_mode',
    }


@pytest.mark.asyncio
async def test_telemetry_failure_does_not_discard_successful_search(monkeypatch):
    fact = make_edge('edge-a', anchor=NOW)
    _client, save = install_search(monkeypatch, [fact])
    save.side_effect = RuntimeError('database unavailable')

    result = await server.search_memory_facts(query='fact', max_facts=1)

    assert [returned['uuid'] for returned in result['facts']] == ['edge-a']
