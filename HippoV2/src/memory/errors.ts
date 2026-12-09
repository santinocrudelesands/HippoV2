const MAX_ERROR_LENGTH = 240;

/** Redact common credential forms before errors enter tools, ledgers, or audit logs. */
export function safeFailure(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/\bauthorization\b\s*[=:]\s*(?:bearer\s+)?[^\s,;"'}]+/giu, 'Authorization: [redacted]')
    .replace(/\bbearer\s+[A-Za-z0-9._~+\/=:-]+/giu, 'Bearer [redacted]')
    .replace(/(["']?\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)\b["']?\s*[=:]\s*["']?)[^\s,;"'}]+/giu, '$1[redacted]')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token|secret|password)=)[^&#\s]+/giu, '$1[redacted]')
    .slice(0, MAX_ERROR_LENGTH);
}
