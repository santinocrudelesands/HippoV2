# Reviewed reconciliation job

HippoV2 runs a daily reconciliation workflow that compares active canonical Markdown records with their Mem0 and Graphiti projections. It previews inconsistencies, reviews each suggested repair, applies only approved bounded repairs, and records rejected suggestions in the audit log.

## Workflow

The LangGraph Studio export is `hippo_reconcile_job`:

```text
preview_reconciliation
  -> review_reconciliation
  -> apply_approved_reconciliation
  -> finalize_reconciliation
```

`reconcile_preview` and `reconcile_apply` remain available as separate MCP tools for manual operation. The scheduled job composes the same maintenance implementation with a review gate in between.

## Reviewer configuration

Reviewer settings live separately from backend credentials:

```text
.env              Mem0, Graphiti, workspace, and LangSmith settings
.env.reconcile    local reconciliation reviewer settings
```

Create the private reviewer file from the committed template:

```bash
cp .env.reconcile.example .env.reconcile
```

The project ignores `.env.reconcile` in Git. To try another installed Ollama chat/instruct model, edit:

```dotenv
HIPPO_RECONCILE_REVIEW_MODEL=qwen2.5:7b-instruct
```

Then run:

```bash
ollama list
npm run reconcile:job
```

The available settings are:

```dotenv
HIPPO_RECONCILE_REVIEW_MODE=ollama
HIPPO_RECONCILE_REVIEW_MODEL=qwen2.5:7b-instruct
HIPPO_RECONCILE_REVIEW_ENDPOINT=http://127.0.0.1:11434/api/chat
HIPPO_RECONCILE_REVIEW_TIMEOUT_MS=15000
```

Set `HIPPO_RECONCILE_REVIEW_MODE=deterministic` to disable model calls while retaining hard safety checks. Process environment variables override `.env.reconcile`. Both direct job runs and LangGraph Studio load `.env.reconcile` from the HippoV2 working directory; the systemd service also loads it explicitly.

## Safety and rejection behavior

Deterministic checks run before the model and cannot be overridden. The job rejects `uncheckable`, `orphan`, unsupported, ambiguous, and potentially destructive suggestions. The model may reject an otherwise eligible repair, but it cannot approve a repair denied by deterministic policy.

Ollama must return JSON containing `decision: "approve" | "reject"`. Invalid output, timeout, or model unavailability becomes a safe rejection. Rejected suggestions are omitted from apply and recorded as `reconciliation_review_rejected` audit events without raw memory content.

The apply step only reprojects known missing backend objects or deduplicates supported stale Mem0 references. It does not perform archive or hard-delete actions.

## systemd timer

Version-controlled units are under `deploy/systemd/`. The installed user timer runs daily at 03:15 with up to 15 minutes of randomized delay and uses `Persistent=true`.

Install or refresh the units:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/systemd/hippo-v2-reconcile.service ~/.config/systemd/user/
cp deploy/systemd/hippo-v2-reconcile.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now hippo-v2-reconcile.timer
```

Inspect or run it manually:

```bash
systemctl --user status hippo-v2-reconcile.timer
systemctl --user start hippo-v2-reconcile.service
journalctl --user -u hippo-v2-reconcile.service
```
