from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from services.queue_service import QueueService


@pytest.mark.asyncio
async def test_ingestion_persists_decay_anchor_from_explicit_reference_time_not_edge_valid_at():
    reference_time = datetime(2026, 2, 3, 4, 5, tzinfo=timezone.utc)
    llm_extracted_valid_at = datetime(1999, 1, 1, tzinfo=timezone.utc)
    edge = SimpleNamespace(
        expired_at=None,
        valid_at=llm_extracted_valid_at,
        attributes={'decay_anchor_at': llm_extracted_valid_at.isoformat()},
        save=AsyncMock(),
    )
    client = SimpleNamespace(
        add_episode=AsyncMock(return_value=SimpleNamespace(edges=[edge])),
        driver=object(),
    )
    queue = QueueService()
    await queue.initialize(client)

    async def run_immediately(_group_id, process_func):
        await process_func()
        return 1

    queue.add_episode_task = run_immediately

    await queue.add_episode(
        group_id='group-a',
        name='episode',
        content='content',
        source_description='source',
        episode_type='text',
        entity_types=None,
        uuid='episode-a',
        reference_time=reference_time,
        memory_type='decision',
    )

    assert edge.attributes['decay_anchor_at'] == reference_time.isoformat()
    assert edge.attributes['decay_anchor_at'] != llm_extracted_valid_at.isoformat()
    edge.save.assert_awaited_once_with(client.driver)
