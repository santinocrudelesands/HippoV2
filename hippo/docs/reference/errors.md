# Errors and Failure Modes

| Symptom or Error | Meaning | User Action |
|---|---|---|
| HTTP `/health` is ok but MCP `health` is degraded | Hippo process is alive, but a classifier or backend is unhealthy | Use MCP `health` details to identify classifier, Mem0, or Graphiti |
| `fetch failed` for Graphiti | Hippo cannot reach Graphiti MCP | Check `GRAPHITI_MCP_URL`, Docker network, and Graphiti logs |
| `fetch failed` for Mem0 | Hippo cannot reach hosted Mem0 MCP | Check `MEM0_API_KEY`, `MEM0_MCP_URL`, and outbound network |
| `needs_confirmation` | Policy requires review | Inspect `validated_decision.reason` |
| `skipped` | Policy rejected storage | Check for temporary, secret, unknown, low-confidence, or missing canonical memory |
| Empty recall | No relevant memory, indexing delay, query mismatch, wrong scope/project, or backend outage | Check `backend_errors`, MCP `health`, and `project_id` |
| Graphiti `/health` is healthy but MCP health fails | Graphiti process is alive but Neo4j status check failed | Check Neo4j credentials and `get_status` result |
| OpenCode cannot reach Hippo | MCP endpoint or port mismatch | Confirm `.opencode/opencode.json` points to the published Hippo port |
| Compose says required variable missing | `.env` has blank required values | Fill all required values in root `.env` |
| Docker service cannot reach host Ollama | Container uses `localhost` for a host service | Use `host.docker.internal` from containers |
