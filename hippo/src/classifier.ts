import { MemoryDecisionSchema, RecallIntentSchema, type ClassifierInput, type MemoryDecision, type RecallIntent } from './schemas.js';

const MEMORY_SYSTEM = `You are a memory routing classifier.

Your job is to classify candidate memories for a unified agent memory system.

You do not talk to the user. You do not call tools. You do not store anything. You only return valid JSON matching the schema.

Backends: mem0 for user preferences/profile/communication style/cross-project behavior/stable assistant behavior preferences. graphiti for project facts, repo facts, system configuration, technical procedures, architectural decisions, bug hypotheses, bug root causes, entity relationships, temporal facts, provenance-sensitive facts. both only when candidate contains both. none for duplicate, low-value, unsafe, secret, or not worth storing.

Rules: Infer meaning from context. Do not rely on keywords. Do not invent facts. If secrets, return decision=skip backend=none type=secret sensitivity=secret. If confidence below 0.70, return ask or skip. Keep canonical_memory short, specific, durable. Return JSON only.

Return exactly this object shape and only use these enum values:
{
  "decision": "store" | "skip" | "ask" | "forget",
  "backend": "mem0" | "graphiti" | "both" | "none",
  "type": "session" | "temporary_tool_output" | "bug_hypothesis" | "preference" | "user_profile" | "project_config" | "procedure" | "decision" | "bug_root_cause" | "entity_fact" | "temporary" | "secret" | "unknown",
  "confidence": number,
  "canonical_memory": string | null,
  "scope": "global" | "project" | "repo" | "session",
  "entities": string[],
  "sensitivity": "safe" | "personal" | "secret" | "unknown",
  "conflict": boolean,
  "conflict_policy": "none" | "supersedes_existing" | "conflicts_with_existing" | "needs_review",
  "dedupe_key": string | null,
  "reason": string
}`;

const BRIEF_SYSTEM = `You are a memory brief writer. Given memory search results, produce a compact brief for an AI coding assistant. Include only relevant information. Deduplicate. Mention conflicts only if task-relevant. Do not include secrets. Output concise bullet points only.`;

const RECALL_INTENT_SYSTEM = `You are a memory recall intent classifier.

Your job is to decide which already-started memory search results should be included in the final answer. You do not decide which searches run. Mem0 and Graphiti searches have already been started in parallel.

Backends: mem0 is best for user preferences, user profile, communication style, cross-project behavior, and stable assistant behavior preferences. graphiti is best for project facts, repo facts, system configuration, technical procedures, architectural decisions, bug root causes, entity relationships, temporal facts, and provenance-sensitive facts.

Rules: Infer meaning from context. Do not rely on hardcoded keywords. Use both only for broad or mixed queries. Use neither only when memory is unlikely to help. Return JSON only.

Return exactly this object shape and only use these enum values:
{
  "include_mem0": boolean,
  "include_graphiti": boolean,
  "expected_types": ["session" | "temporary_tool_output" | "bug_hypothesis" | "preference" | "user_profile" | "project_config" | "procedure" | "decision" | "bug_root_cause" | "entity_fact"],
  "reason": string
}`;

const RECALL_BACKEND_SYSTEM = `Classify memory recall intent.

Backends:
m = user preferences/profile/style
g = project/repo facts/config/procedures/decisions/bugs/entities
b = both
n = no useful memory

Return exactly one letter: m, g, b, or n.`;

export class ClassifierClient {
  constructor(private cfg: { apiKey?: string; baseUrl?: string; model?: string; timeoutMs: number }) {}

  private requireConfig() {
    const { apiKey, baseUrl, model } = this.cfg;
    if (!apiKey || !baseUrl || !model) throw new Error('Missing LLM configuration. Set HIPPO_MEMORY_LLM_* or HIPPO_RECALL_LLM_* for task-specific models, or HIPPO_LLM_* / MEMORY_ROUTER_LLM_* as fallbacks.');
    return { apiKey, baseUrl, model };
  }

  private async chatJson<T>(system: string, input: unknown, parse: (v: unknown) => T, maxTokens?: number): Promise<T> {
    const cfg = this.requireConfig();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    try {
      const baseUrl = cfg.baseUrl.endsWith('/') ? cfg.baseUrl : `${cfg.baseUrl}/`;
      const res = await fetch(new URL('chat/completions', baseUrl).toString(), {
        method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.model, temperature: 0, ...(maxTokens ? { max_tokens: maxTokens } : {}), response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }] })
      });
      if (!res.ok) throw new Error(`Classifier HTTP ${res.status}: ${await res.text()}`);
      const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error('Classifier returned no content.');
      return parse(JSON.parse(content));
    } finally { clearTimeout(timeout); }
  }

  private async chatText(system: string, input: unknown, maxTokens?: number): Promise<string> {
    const cfg = this.requireConfig();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    try {
      const baseUrl = cfg.baseUrl.endsWith('/') ? cfg.baseUrl : `${cfg.baseUrl}/`;
      const res = await fetch(new URL('chat/completions', baseUrl).toString(), {
        method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.model, temperature: 0, ...(maxTokens ? { max_tokens: maxTokens } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }] })
      });
      if (!res.ok) throw new Error(`Classifier HTTP ${res.status}: ${await res.text()}`);
      const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
      return data.choices?.[0]?.message?.content ?? '';
    } finally { clearTimeout(timeout); }
  }

  classifyMemory(input: ClassifierInput): Promise<MemoryDecision> { return this.chatJson(MEMORY_SYSTEM, input, (v) => MemoryDecisionSchema.parse(v)); }

  classifyRecallIntent(input: unknown): Promise<RecallIntent> { return this.chatJson(RECALL_INTENT_SYSTEM, input, (v) => RecallIntentSchema.parse(v)); }

  async classifyRecallBackend(input: unknown): Promise<'m' | 'g' | 'b' | 'n'> {
    const out = (await this.chatText(RECALL_BACKEND_SYSTEM, input, 1)).trim().toLowerCase()[0];
    if (out === 'm' || out === 'g' || out === 'b' || out === 'n') return out;
    throw new Error(`Recall backend classifier returned invalid output: ${out ?? ''}`);
  }

  async writeBrief(input: unknown): Promise<string[]> {
    const out = await this.chatText(BRIEF_SYSTEM, input);
    return out.split('\n').map((line) => line.trim()).filter(Boolean);
  }
}
