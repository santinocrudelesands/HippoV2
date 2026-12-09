import { appendFile, mkdir } from "node:fs/promises";

const DEFAULT_ROUTER_URL = "http://localhost:8766/mcp";
const EVENTS_DIR = ".hippo";
const EVENTS_FILE = "events.jsonl";
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /m0-[A-Za-z0-9_-]{8,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9_]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

function redact(text) {
  let out = String(text ?? "");
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[REDACTED]");
  return out;
}

function textFromParts(parts) {
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((part) => part?.type === "text" && !part?.synthetic)
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
}

function extractText(input, output) {
  return redact(
    textFromParts(output?.parts) ||
    textFromParts(input?.parts) ||
    output?.message?.content ||
    input?.message?.content ||
    output?.message?.text ||
    input?.message?.text ||
    output?.text ||
    input?.text ||
    ""
  ).slice(0, 6000);
}

function parseMcpResponse(body) {
  const trimmed = body.trim();
  const dataLine = trimmed.split("\n").find((line) => line.startsWith("data: "));
  const jsonText = dataLine ? dataLine.slice(6) : trimmed;
  const rpc = JSON.parse(jsonText);
  if (rpc.error) throw new Error(rpc.error.message || JSON.stringify(rpc.error));
  const text = rpc.result?.content?.find((item) => item.type === "text")?.text;
  if (!text) return rpc.result;
  try { return JSON.parse(text); } catch { return text; }
}

async function callRouter(routerUrl, name, args, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(routerUrl, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "accept": "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`hippo HTTP ${response.status}: ${body.slice(0, 300)}`);
    return parseMcpResponse(body);
  } finally {
    clearTimeout(timeout);
  }
}

async function projectId($, directory) {
  try {
    const result = await $`git rev-parse --show-toplevel`.quiet();
    const top = result.stdout.toString().trim();
    if (top) return top.split("/").filter(Boolean).at(-1) || "project";
  } catch {}
  return String(directory || process.cwd()).split("/").filter(Boolean).at(-1) || "project";
}

function eventMessage(label, result) {
  const decision = result?.validated_decision || result?.raw_decision || {};
  const backend = decision.backend || "none";
  const type = decision.type || "unknown";
  const status = result?.status || "unknown";
  return {
    message: `${label}: ${status} (${backend}/${type})`,
    status,
    backend,
    type,
    reason: result?.reason || decision.reason,
  };
}

function toolName(input, output) {
  return String(
    input?.tool ||
    input?.toolName ||
    input?.name ||
    input?.call?.name ||
    input?.args?.name ||
    output?.tool ||
    output?.toolName ||
    output?.name ||
    ""
  );
}

function parseToolResult(input, output) {
  const candidates = [
    output?.result,
    output?.output,
    output?.text,
    input?.output,
    input?.result,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (typeof candidate === "object") return candidate;
    if (typeof candidate !== "string") continue;
    try { return JSON.parse(candidate); } catch {}
  }

  const content = output?.content || input?.content;
  if (Array.isArray(content)) {
    const text = content.find((item) => item?.type === "text")?.text;
    if (text) {
      try { return JSON.parse(text); } catch {}
    }
  }

  return null;
}

export const HippoAuto = async ({ $, client, directory }) => {
  const routerUrl = process.env.HIPPO_URL || DEFAULT_ROUTER_URL;
  const enabled = process.env.HIPPO_AUTO_PLUGIN === "true";
  if (!enabled) return {};
  const captureEvery = Number(process.env.HIPPO_CAPTURE_EVERY_N || 5);
  const promptTimeoutMs = Number(process.env.HIPPO_PROMPT_TIMEOUT_MS || 3000);
  const autoCapture = process.env.HIPPO_AUTO_CAPTURE !== "false";
  const promptRecall = process.env.HIPPO_RECALL_ON_PROMPT !== "false";
  const project = await projectId($, directory);
  const recent = [];
  const pendingContext = [];
  let promptCount = 0;
  let lastPromptKey = "";
  let lastPromptAt = 0;

  async function recordEvent(event) {
    const dir = `${directory || process.cwd()}/${EVENTS_DIR}`;
    const file = `${dir}/${EVENTS_FILE}`;
    const entry = {
      ts: new Date().toISOString(),
      project,
      ...event,
    };
    try {
      await mkdir(dir, { recursive: true });
      await appendFile(file, JSON.stringify(entry) + "\n", "utf8");
    } catch (error) {
      await log("warn", "failed to write hippo event", { error: String(error) });
    }
  }

  async function log(level, message, extra = {}) {
    try { await client?.app?.log?.({ body: { service: "hippo-auto", level, message, extra } }); } catch {}
  }

  async function notify(level, message, extra = {}) {
    await log(level, message, extra);
    try {
      await recordEvent({ level, message, ...extra });
    } catch {}
    const variant = level === "warn" ? "warning" : level === "error" ? "error" : extra.status === "stored" ? "success" : "info";
    if (typeof client?.tui?.showToast === "function") {
      try { await client.tui.showToast({ body: { title: "hippo", message, variant, duration: 4000 } }); } catch {}
    }
    const toast = client?.tui?.toast || client?.app?.toast || client?.toast;
    if (typeof toast === "function") {
      try { await toast({ title: "hippo", message, description: extra.backend ? `backend: ${extra.backend}` : undefined }); } catch {}
    }
  }

  async function notifyRememberResult(label, result) {
    const { message, status, backend, type, reason } = eventMessage(label, result);
    const level = status === "stored" ? "info" : status === "skipped" ? "warn" : "info";
    await notify(level, message, {
      status,
      backend,
      type,
      reason,
    });
  }

  async function handleUserPrompt(input, output) {
    const content = extractText(input, output);
    if (content.length < 3) return;
    const now = Date.now();
    const key = content.slice(0, 500);
    if (key === lastPromptKey && now - lastPromptAt < 1500) return;
    lastPromptKey = key;
    lastPromptAt = now;
    promptCount++;
    recent.push({ role: "user", content, ts: new Date().toISOString() });
    while (recent.length > 10) recent.shift();

    if (promptRecall) {
      Promise.resolve().then(async () => {
        try {
          const recalled = await callRouter(routerUrl, "recall", {
            query: content,
            scope: "project",
            project_id: project,
            budget_tokens: 500,
          }, promptTimeoutMs);
          if (Array.isArray(recalled.memory_brief) && recalled.memory_brief.length) {
            pendingContext.push(`## Hippo Context\n${recalled.memory_brief.join("\n")}`);
          }
        } catch (error) {
          if (process.env.HIPPO_DEBUG) {
            await log("warn", "prompt recall skipped or timed out", { error: String(error) });
          }
        }
      });
    }

    if (autoCapture && captureEvery > 0 && promptCount % captureEvery === 0) {
      const summary = recent.map((m) => `${m.role}: ${m.content}`).join("\n\n");
      Promise.resolve().then(async () => {
        try {
          const result = await callRouter(routerUrl, "remember", {
            content: `Extract only durable memories from this recent OpenCode exchange. Skip transient logs and failed attempts.\n\n${summary}`,
            scope: "project",
            project_id: project,
            source: "assistant_summary",
            current_task: "OpenCode periodic automatic memory capture",
            force: false,
          });
          await notifyRememberResult("periodic memory", result);
        } catch (error) {
          await log("warn", "periodic capture failed", { error: String(error) });
        }
      });
    }
  }

  async function transformMessages(_input, output) {
    if (!pendingContext.length || !Array.isArray(output?.messages)) return;
    const firstUser = output.messages.find((message) => message?.info?.role === "user" && Array.isArray(message.parts));
    if (!firstUser) return;
    const block = [...new Set(pendingContext.splice(0))].join("\n\n");
    if (!block) return;
    firstUser.parts.unshift({ type: "text", text: block });
  }

  async function captureCompaction(input, output) {
    if (!recent.length) return;
    const summary = recent.map((m) => `${m.role}: ${m.content}`).join("\n\n");
    try {
      const result = await callRouter(routerUrl, "remember", {
        content: `Session is compacting. Store only durable decisions, project config, user preferences, procedures, or confirmed bug root causes from this session.\n\n${summary}`,
        scope: "project",
        project_id: project,
        source: "assistant_summary",
        current_task: `OpenCode compaction capture ${input?.sessionID || ""}`.trim(),
        force: false,
      });
      await notifyRememberResult("compaction memory", result);
      const recalled = await callRouter(routerUrl, "recall", {
        query: "Current project state, decisions, preferences, procedures, and bug root causes",
        scope: "project",
        project_id: project,
        budget_tokens: 800,
      });
      if (Array.isArray(recalled.memory_brief) && recalled.memory_brief.length && Array.isArray(output?.context)) {
        output.context.push(`## Hippo Context\n${recalled.memory_brief.join("\n")}`);
      }
    } catch (error) {
      await log("warn", "compaction capture failed", { error: String(error) });
    }
  }

  async function handleToolAfter(input, output) {
    const name = toolName(input, output);
    if (/hippo(_|\.)remember$/.test(name) || name === "remember") {
      const result = parseToolResult(input, output);
      if (result?.status || result?.validated_decision || result?.raw_decision) {
        await notifyRememberResult("tool memory", result);
      }
    }

    const toolOutput = redact(input?.output || output?.output || "");
    if (toolOutput.length < 80 || !/(Error:|Exception:|Traceback|panic:|fatal:|EADDRINUSE|FAIL)/i.test(toolOutput)) return;
    const command = input?.args?.command ? `Command: ${input.args.command}\n` : "";
    try {
      const recalled = await callRouter(routerUrl, "recall", {
        query: `${command}${toolOutput.slice(0, 1000)}`,
        scope: "project",
        project_id: project,
        budget_tokens: 500,
      });
      if (Array.isArray(recalled.memory_brief) && recalled.memory_brief.length) {
        pendingContext.push(`## Prior Error Memory\n${recalled.memory_brief.join("\n")}`);
      }
    } catch (error) {
      await log("warn", "tool error recall failed", { error: String(error) });
    }
  }

  return {
    "chat.message": handleUserPrompt,
    "message.updated": handleUserPrompt,
    "experimental.chat.messages.transform": transformMessages,
    "experimental.session.compacting": captureCompaction,
    "tool.execute.after": handleToolAfter,
  };
};

export default HippoAuto;
