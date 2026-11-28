export type LogLevel = "error" | "warn" | "info" | "debug";

const LEVELS: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

export interface LogContext {
  [key: string]: unknown;
}

export interface Logger {
  error(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  debug(message: string, context?: LogContext): void;
  child(context: LogContext): Logger;
}

export interface LoggerOptions {
  level?: LogLevel;
  format?: "text" | "json";
  /** Receives one fully formatted line. Defaults to process.stderr. */
  sink?: (line: string) => void;
}

const SECRET_KEY = /(token|secret|password|api[_-]?key|authorization|cookie)/i;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY.test(key) ? "[redacted]" : redact(entry);
    }
    return out;
  }
  return value;
}

function formatText(level: LogLevel, message: string, context: LogContext): string {
  const entries = Object.entries(context);
  const suffix = entries.length
    ? ` ${entries.map(([key, value]) => `${key}=${stringify(value)}`).join(" ")}`
    : "";
  return `[codex-the-nerd] ${level} ${message}${suffix}`;
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? "warn";
  const format = options.format ?? "text";
  const sink = options.sink ?? ((line: string) => process.stderr.write(`${line}\n`));
  const threshold = LEVELS[level];

  const make = (base: LogContext): Logger => {
    const emit = (entryLevel: LogLevel, message: string, context?: LogContext) => {
      if (LEVELS[entryLevel] > threshold) return;
      const merged = redact({ ...base, ...context }) as LogContext;
      const line =
        format === "json"
          ? JSON.stringify({
              ts: new Date().toISOString(),
              level: entryLevel,
              message,
              ...merged,
            })
          : formatText(entryLevel, message, merged);
      sink(line);
    };
    return {
      error: (message, context) => emit("error", message, context),
      warn: (message, context) => emit("warn", message, context),
      info: (message, context) => emit("info", message, context),
      debug: (message, context) => emit("debug", message, context),
      child: (context) => make({ ...base, ...context }),
    };
  };

  return make({});
}

export const silentLogger: Logger = {
  error: () => {},
  warn: () => {},
  info: () => {},
  debug: () => {},
  child: () => silentLogger,
};
