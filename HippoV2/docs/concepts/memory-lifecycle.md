# Memory Lifecycle

1. A caller submits an explicit memory candidate.
2. Safety policy rejects secret-looking content.
3. The classifier assigns memory type, confidence, and authority route.
4. Uncertain candidates become proposal files.
5. Explicit approval creates a pending ledger operation.
6. Mem0 or Graphiti receives the live memory write according to the route.
7. The ledger records returned backend IDs and marks the operation completed, or records a redacted failure and leaves it retryable.
8. Recall searches live Mem0/Graphiti authorities and optional Wiki context; ledger backup recall is opt-in and labeled stale.
9. Archive/deletion first mutates the live authority object, then updates or removes the ledger entry.
10. Reconciliation checks recorded backend references and preserves valid refs while replacing only known-missing refs.

Approval never bypasses secret rejection. Knowledge ingestion never creates active memory automatically.
