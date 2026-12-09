# HippoV2 modifications to getzep/graphiti upstream commit ff7e29ccd127d8d9721b5cbb2163a6407ef915fe (Apache-2.0 Section 4(b)).
"""
Pytest configuration for MCP server tests.
This file prevents pytest from loading the parent project's conftest.py
"""

import sys
from pathlib import Path

import pytest

# Add src and tests directories to Python path for imports
src_path = Path(__file__).parent.parent / 'src'
sys.path.insert(0, str(src_path))
tests_path = Path(__file__).parent
sys.path.insert(0, str(tests_path))

from config.schema import GraphitiConfig  # noqa: E402

LEGACY_INTEGRATION_MODULES = {
    'test_async_operations.py',
    'test_comprehensive_integration.py',
    'test_falkordb_integration.py',
    'test_http_integration.py',
    'test_integration.py',
    'test_mcp_integration.py',
    'test_mcp_transports.py',
    'test_stdio_simple.py',
    'test_stress_load.py',
}


def pytest_collection_modifyitems(items):
    """Keep live/legacy MCP scenarios runnable but out of default unit runs."""
    for item in items:
        if item.path.name in LEGACY_INTEGRATION_MODULES:
            item.add_marker(pytest.mark.integration)
            item.add_marker(pytest.mark.slow)


@pytest.fixture
def config():
    """Provide a default GraphitiConfig for tests."""
    return GraphitiConfig()
