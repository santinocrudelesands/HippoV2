# Troubleshooting

Use the MCP `health` tool first when debugging readiness. HTTP `/health` only checks process liveness.

## Compose Reports Missing Variables

If Compose says a required variable is missing, your `.env` still has a blank required value. Fill it in and rerun `docker compose up --build`.

## Graphiti Is Unhealthy

Inspect logs:

```bash
docker compose logs graphiti-mcp
```

Common causes:

- `NEO4J_URI` points to a placeholder or unreachable Aura database.
- `NEO4J_PASSWORD` is wrong.
- Graphiti LLM settings point to `localhost` instead of `host.docker.internal`.
- Your host LLM server is not running.

## Hippo Cannot Reach Graphiti

If Hippo write calls return `fetch failed` for Graphiti while both containers are running, confirm Hippo is using the Compose-internal Graphiti URL:

```env
GRAPHITI_MCP_URL=http://graphiti-mcp:8000/mcp
```

Also confirm both containers are in the same Compose project/network. The clean path is to run `docker compose up --build` from the repo root after creating the root `.env` file.

## Hippo Cannot Reach Mem0

Confirm:

- `MEM0_API_KEY` is set in `.env`.
- `MEM0_MCP_URL` is correct.
- outbound network access from Docker is available.

## OpenCode Cannot Reach Hippo

Confirm:

- Hippo is running and `curl http://localhost:8766/health` works.
- `.opencode/opencode.json` points to the same host port you published.
- if you changed `HIPPO_PORT` to publish `18766`, update OpenCode to `http://localhost:18766/mcp`.

## Remember Skips Unexpectedly

Likely causes:

- candidate looked temporary;
- candidate looked secret-like;
- classifier confidence was below `0.7`;
- classifier returned `unknown`;
- candidate had no canonical memory;
- conflict required review.

Check:

- `validated_decision.decision`
- `validated_decision.type`
- `validated_decision.sensitivity`
- `validated_decision.reason`

## Recall Returns Nothing

Likely causes:

- backend indexing delay;
- query mismatch;
- wrong `scope` or `project_id`;
- Mem0 or Graphiti outage;
- recall intent selected no useful memory;
- memory was skipped and never stored.

Check:

- `backend_errors`
- MCP `health`
- `route.included_backends`
- `route.ignored_backends`
- whether remember and recall used the same `project_id`

## Native Env File Is Ignored

Native Hippo reads `hippo/.env`. The root `.env.example` is for Docker Compose and is not used by native `npm start` or `npm run dev` in `hippo/`.

## Docker Port Mismatch

In Compose, `HIPPO_PORT` controls the host port only. The Hippo container still listens on internal port `8766`. If you set `HIPPO_PORT=18766`, OpenCode should use `http://localhost:18766/mcp`.
