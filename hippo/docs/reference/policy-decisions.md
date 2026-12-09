# Policy Decisions

This page documents deterministic policy outcomes after LLM classification.

| Condition | Policy Result | Reason |
|---|---|---|
| Secret sensitivity or secret type | `skip`, backend `none`, canonical memory cleared | Never store secrets |
| Confidence `< 0.7` and personal sensitivity | `ask`, backend `none` | Low-confidence personal facts need review |
| Confidence `< 0.7` otherwise | `skip`, backend `none` | Avoid low-confidence durable memory |
| Conflict without `supersedes_existing` | `ask`, backend `none` | Avoid silent contradiction |
| Temporary type | `skip`, backend `none` | Temporary context should not be durable |
| Unknown type | `ask`, backend `none` | Needs human or caller review |
| Non-store classifier decision | backend `none` | Do not write skipped/ask/forget decisions |
| Preference or user profile routed away from Mem0 | backend corrected to `mem0` unless `both` | User-level memory belongs in Mem0 |
| Project/entity type routed away from Graphiti | backend corrected to `graphiti` unless `both` | Project knowledge belongs in Graphiti |
| Store decision without canonical memory | `skip`, backend `none` | Nothing safe/canonical to store |

## Force

`force: true` can override `ask` or `skip` into `store` only when the memory is not secret and has canonical memory. It does not override secret rejection.
