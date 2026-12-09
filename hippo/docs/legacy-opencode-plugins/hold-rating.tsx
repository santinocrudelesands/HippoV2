/** @jsxImportSource @opentui/solid */
import { createSignal, Show } from "solid-js"
import type { TuiPluginModule } from "@opencode-ai/plugin/tui"

declare const process: { env: Record<string, string | undefined> }

type Phase = "idle" | "holding" | "confirm"
type Scope = "global" | "project" | "repo" | "session"

type SavedRating = {
  value: number
  savedAt: string
  sessionID?: string
  status?: string
  error?: string
  projectId?: string
  backend?: string
  type?: string
  reason?: string
  dedupeKey?: string
}

type Options = {
  key?: string
  keys?: string[]
  durationMs?: number
  width?: number
  kvKey?: string
  hippoUrl?: string
  projectId?: string
  scope?: Scope
  maxChars?: number
}

const DEFAULT_HIPPO_URL = "http://localhost:8766/mcp"
const DEFAULT_PROJECT_ID = "graphical-mem0"
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /m0-[A-Za-z0-9_-]{8,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9_]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
]

const optionString = (value: unknown, fallback: string) => {
  if (typeof value !== "string") return fallback
  const next = value.trim()
  return next ? next : fallback
}

const optionNumber = (value: unknown, fallback: number) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return value
}

const optionScope = (value: unknown, fallback: Scope): Scope => {
  return value === "global" || value === "project" || value === "repo" || value === "session" ? value : fallback
}

const roundRating = (value: number) => Math.round(value * 10) / 10

const formatRating = (value: number) => value.toFixed(1)

const redact = (text: unknown) => {
  let out = String(text ?? "")
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[REDACTED]")
  return out
}

const textFromParts = (parts: unknown) => {
  if (!Array.isArray(parts)) return ""
  return parts
    .filter((part) => part?.type === "text" && !part?.synthetic)
    .map((part) => part.text ?? "")
    .join("\n")
    .trim()
}

const truncateMiddle = (text: string, maxChars: number) => {
  if (text.length <= maxChars) return text
  const marker = "\n\n[...conversation truncated to fit Hippo payload limit...]\n\n"
  const keep = Math.max(0, maxChars - marker.length)
  const front = Math.floor(keep * 0.35)
  const back = keep - front
  return `${text.slice(0, front)}${marker}${text.slice(-back)}`
}

const parseMcpResponse = (body: string) => {
  const trimmed = body.trim()
  const dataLine = trimmed.split("\n").find((line) => line.startsWith("data: "))
  const jsonText = dataLine ? dataLine.slice(6) : trimmed
  const rpc = JSON.parse(jsonText)
  if (rpc.error) throw new Error(rpc.error.message || JSON.stringify(rpc.error))
  const text = rpc.result?.content?.find((item: { type?: string }) => item.type === "text")?.text
  if (!text) return rpc.result
  try { return JSON.parse(text) } catch { return text }
}

const callHippo = async (routerUrl: string, name: string, args: Record<string, unknown>, timeoutMs = 8000) => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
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
    })
    const body = await response.text()
    if (!response.ok) throw new Error(`hippo HTTP ${response.status}: ${body.slice(0, 300)}`)
    return parseMcpResponse(body)
  } finally {
    clearTimeout(timeout)
  }
}

const fallbackHippoUrl = (routerUrl: string) => routerUrl.includes("localhost") ? routerUrl.replace("localhost", "127.0.0.1") : undefined

const errorMessage = (error: unknown) => {
  if (error instanceof Error) return error.name === "AbortError" ? "Hippo request timed out" : error.message
  return String(error)
}

const readRatings = (value: unknown): SavedRating[] => {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return []
    const record = item as Record<string, unknown>
    if (typeof record.value !== "number" || typeof record.savedAt !== "string") return []
    return [{ value: record.value, savedAt: record.savedAt }]
  })
}

const plugin: TuiPluginModule = {
  id: "hold-rating",
  tui: async (api, rawOptions) => {
    const options = (rawOptions ?? {}) as Options
    const triggerKeys = Array.isArray(options.keys) && options.keys.length > 0
      ? options.keys.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
      : [optionString(options.key, "f8")]
    const durationMs = Math.max(250, optionNumber(options.durationMs, 2000))
    const width = Math.max(8, Math.min(80, Math.floor(optionNumber(options.width, 30))))
    const kvKey = optionString(options.kvKey, "hold-rating.values")
    const hippoUrl = optionString(options.hippoUrl, process.env.HIPPO_URL || DEFAULT_HIPPO_URL)
    const projectId = optionString(options.projectId, DEFAULT_PROJECT_ID)
    const scope = optionScope(options.scope, "project")
    const maxChars = Math.max(2000, Math.floor(optionNumber(options.maxChars, 30000)))

    const [phase, setPhase] = createSignal<Phase>("idle")
    const [value, setValue] = createSignal(0)
    const [captured, setCaptured] = createSignal<number | undefined>()

    let startedAt = 0
    let timer: ReturnType<typeof setInterval> | undefined

    const stopTimer = () => {
      if (!timer) return
      clearInterval(timer)
      timer = undefined
    }

    const reset = () => {
      stopTimer()
      startedAt = 0
      setValue(0)
      setCaptured(undefined)
      setPhase("idle")
    }

    const tick = () => {
      const elapsed = Date.now() - startedAt
      setValue(roundRating(Math.min(10, (elapsed / durationMs) * 10)))
    }

    const startRating = () => {
      if (phase() === "confirm") return
      if (phase() === "holding") return
      startedAt = Date.now()
      setCaptured(undefined)
      setValue(0)
      setPhase("holding")
      stopTimer()
      timer = setInterval(tick, 33)
      tick()
    }

    const captureRating = () => {
      if (phase() !== "holding") return
      tick()
      stopTimer()
      setCaptured(value())
      setPhase("confirm")
    }

    const toggleRating = () => {
      if (phase() === "holding") {
        captureRating()
        return
      }
      if (phase() === "confirm") {
        void save()
        return
      }
      startRating()
    }

    const conversationContext = (sessionID: string) => {
      const messages = api.state.session.messages(sessionID)
      const lines = messages.flatMap((message) => {
        const id = message?.id
        if (!id) return []
        const text = textFromParts(api.state.part(id))
        if (!text) return []
        const role = message.role || "message"
        return [`${role}: ${text}`]
      })
      return truncateMiddle(redact(lines.join("\n\n")), maxChars)
    }

    const currentSessionID = () => {
      const current = api.route.current
      if (current.name === "session" && typeof current.params?.sessionID === "string") return current.params.sessionID
      for (let index = 0; index < api.state.session.count(); index++) {
        const session = api.state.session.get(String(index)) as { id?: string } | undefined
        if (session?.id) return session.id
      }
      return undefined
    }

    const save = async () => {
      if (phase() !== "confirm") return
      const rating = captured()
      if (rating === undefined) return
      api.ui.toast({ variant: "info", title: "Saving memory", message: `importance ${formatRating(rating)}`, duration: 1200 })
      reset()
      const sessionID = currentSessionID()
      const existing = readRatings(api.kv.get(kvKey, []))
      const savedAt = new Date().toISOString()
      const entry: SavedRating = { value: rating, savedAt, sessionID, projectId }
      const next = [...existing, entry]
      api.kv.set(kvKey, next)

      if (!sessionID) {
        entry.status = "no_session"
        api.kv.set(kvKey, next)
        api.ui.toast({ variant: "warning", title: "No session", message: "Rating saved locally only", duration: 2400 })
        return
      }

      const context = conversationContext(sessionID)
      if (!context) {
        entry.status = "no_context"
        api.kv.set(kvKey, next)
        api.ui.toast({ variant: "warning", title: "No conversation context", message: "Rating saved locally only", duration: 2400 })
        return
      }

      try {
        const rememberArgs = {
          content: `The user explicitly invoked F8 to save a durable memory from the current conversation with importance ${formatRating(rating)}. Extract the most relevant durable memory from the context below and store it. Skip transient logs, temporary facts, and failed attempts unless they reveal a durable lesson.\n\n${context}`,
          scope,
          project_id: projectId,
          source: "explicit",
          current_task: "OpenCode F8 rated memory capture",
          importance: rating,
          force: true,
        }
        let result: Record<string, unknown>
        try {
          result = await callHippo(hippoUrl, "remember", rememberArgs) as Record<string, unknown>
        } catch (error) {
          const fallbackUrl = fallbackHippoUrl(hippoUrl)
          if (!fallbackUrl) throw error
          result = await callHippo(fallbackUrl, "remember", rememberArgs) as Record<string, unknown>
        }
        const status = typeof result?.status === "string" ? result.status : "unknown"
        const decision = (result?.validated_decision || result?.raw_decision || {}) as Record<string, unknown>
        entry.status = status
        entry.backend = typeof decision.backend === "string" ? decision.backend : undefined
        entry.type = typeof decision.type === "string" ? decision.type : undefined
        entry.reason = typeof result?.reason === "string" ? result.reason : typeof decision.reason === "string" ? decision.reason : undefined
        entry.dedupeKey = typeof decision.dedupe_key === "string" ? decision.dedupe_key : undefined
        api.kv.set(kvKey, next)
        api.ui.toast({
          variant: status === "stored" ? "success" : status === "skipped" || status === "needs_confirmation" ? "warning" : "info",
          title: status === "stored" ? "Memory saved" : "Hippo memory",
          message: `${status} · ${projectId} · importance ${formatRating(rating)}`,
          duration: 3000,
        })
      } catch (error) {
        entry.status = "error"
        entry.error = errorMessage(error)
        api.kv.set(kvKey, next)
        api.ui.toast({ variant: "error", title: "Hippo unavailable", message: entry.error.slice(0, 120), duration: 5000 })
      }
    }

    const cancel = () => {
      if (phase() === "idle") return
      reset()
    }

    api.lifecycle.onDispose(reset)

    api.keymap.registerLayer({
      commands: [
        {
          name: "hold-rating.start",
          title: "Start/capture rating",
          category: "Plugin",
          namespace: "palette",
          slashName: "rating-start",
          run: toggleRating,
        },
        {
          name: "hold-rating.capture",
          title: "Capture rating",
          hidden: true,
          run: captureRating,
        },
        {
          name: "hold-rating.save",
          title: "Save hold rating",
          hidden: true,
          run: save,
        },
        {
          name: "hold-rating.cancel",
          title: "Cancel hold rating",
          hidden: true,
          run: cancel,
        },
      ],
      bindings: [
        ...triggerKeys.map((key) => ({
          key,
          event: "press",
          preventDefault: true,
          cmd: "hold-rating.start",
        })),
        {
          key: "escape",
          event: "press",
          preventDefault: true,
          cmd: "hold-rating.cancel",
        },
      ],
    })

    api.slots.register({
      slots: {
        app_bottom(ctx) {
          const rating = () => captured() ?? value()
          const filled = () => Math.round((value() / 10) * width)
          const empty = () => width - filled()
          const skin = () => ctx.theme.current

          return (
            <Show
              when={phase() !== "idle"}
              fallback={
                <box width="100%" justifyContent="center" paddingBottom={1}>
                  <text fg={skin().textMuted}>Rating: F8 start · F8 capture</text>
                </box>
              }
            >
              <box width="100%" justifyContent="center" paddingBottom={1}>
                <box border borderColor={skin().border} backgroundColor={skin().backgroundPanel} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="row" gap={1}>
                  <Show when={phase() === "confirm"} fallback={<><text fg={skin().textMuted}>Hold rating</text><text fg={skin().primary}>[{"█".repeat(filled())}</text><text fg={skin().textMuted}>{"░".repeat(empty())}]</text><text fg={skin().text}>{formatRating(value())} / 10.0</text></>}>
                    <text fg={skin().text}>Rating: {formatRating(rating())}</text><text fg={skin().warning}>Save?</text><text fg={skin().textMuted}>F8 save · Esc cancel</text>
                  </Show>
                </box>
              </box>
            </Show>
          )
        },
      },
    })
  },
}

export default plugin
