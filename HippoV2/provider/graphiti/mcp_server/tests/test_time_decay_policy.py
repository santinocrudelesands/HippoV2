import json
from pathlib import Path

import pytest

from utils.time_decay_policy import load_time_decay_policy


def test_default_graphiti_decay_policy_loads_every_memory_type():
    policy = load_time_decay_policy()
    assert policy.policy_version == '1'
    assert policy.overfetch_multiplier == 3
    assert not hasattr(policy, 'successful_use_log_gain')
    assert policy.memory_types['decision'].floor == 0.30
    assert set(policy.memory_types) == {
        'session', 'temporary_tool_output', 'bug_hypothesis', 'procedure',
        'project_config', 'entity_fact', 'bug_root_cause', 'decision', 'preference'
    }


def test_custom_graphiti_decay_policy_path_is_used(tmp_path: Path):
    default = load_time_decay_policy().model_dump(mode='json')
    default['policy_version'] = 'custom-test'
    custom = tmp_path / 'policy.json'
    custom.write_text(json.dumps(default), encoding='utf8')
    assert load_time_decay_policy(custom).policy_version == 'custom-test'


@pytest.mark.parametrize(
    ('field', 'value'),
    [
        ('overfetch_multiplier', 0),
    ],
)
def test_graphiti_decay_policy_rejects_invalid_top_level_values(tmp_path: Path, field: str, value: float):
    candidate = load_time_decay_policy().model_dump(mode='json')
    candidate[field] = value
    custom = tmp_path / 'invalid.json'
    custom.write_text(json.dumps(candidate), encoding='utf8')
    with pytest.raises(ValueError, match=field):
        load_time_decay_policy(custom)


def test_graphiti_decay_policy_rejects_invalid_memory_type_values(tmp_path: Path):
    candidate = load_time_decay_policy().model_dump(mode='json')
    candidate['memory_types']['decision']['floor'] = 1.1
    custom = tmp_path / 'invalid.json'
    custom.write_text(json.dumps(candidate), encoding='utf8')
    with pytest.raises(ValueError, match='floor'):
        load_time_decay_policy(custom)


def test_graphiti_decay_policy_rejects_coercible_string_numbers(tmp_path: Path):
    candidate = load_time_decay_policy().model_dump(mode='json')
    candidate['overfetch_multiplier'] = '3'
    custom = tmp_path / 'coercive.json'
    custom.write_text(json.dumps(candidate), encoding='utf8')
    with pytest.raises(ValueError, match='overfetch_multiplier'):
        load_time_decay_policy(custom)


def test_graphiti_decay_policy_rejects_removed_reinforcement_setting(tmp_path: Path):
    candidate = load_time_decay_policy().model_dump(mode='json')
    candidate['successful_use_log_gain'] = 0.25
    custom = tmp_path / 'reinforcement.json'
    custom.write_text(json.dumps(candidate), encoding='utf8')
    with pytest.raises(ValueError, match='successful_use_log_gain'):
        load_time_decay_policy(custom)
