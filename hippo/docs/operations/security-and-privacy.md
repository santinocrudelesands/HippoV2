# Security and Privacy

Hippo handles user preferences, project facts, and operational details. Treat memory content as sensitive by default.

## Data Flow

Candidate memory can be seen by:

- Hippo;
- the memory classifier LLM endpoint;
- Mem0, for user-level memories;
- Graphiti and Neo4j, for project/entity memories;
- logs or debugging tools if callers print request/response bodies.

## Secrets

Do not submit secrets as candidate memories.

Examples of secrets:

- API keys;
- tokens;
- passwords;
- private keys;
- credentials;
- connection strings with embedded secrets.

Hippo policy attempts to reject secret-like content, but callers should avoid sending it in the first place.

## API Keys

- Store API keys in `.env` files, not committed docs or source.
- Commit `.env.example` templates only.
- `MEM0_API_KEY` is sent to Mem0 as `Authorization: Token ...`.
- LLM API keys are sent to their configured OpenAI-compatible endpoints.

## Backend Trust Boundary

Mem0 and Graphiti have different storage roles:

- Mem0 stores user preferences and user profile memory.
- Graphiti stores project facts, procedures, decisions, and entity relationships.

Do not configure OpenCode to call Hippo, Mem0, and Graphiti as peer memory servers for normal use. That bypasses Hippo's routing and safety policy.

## Logs

Avoid logging raw memory content in production. If debugging requires request bodies, scrub secrets and personal data before sharing logs.

## Retention

Hippo routes data to downstream backends. Retention, deletion, and backup behavior depend on Mem0 and Graphiti/Neo4j configuration.
