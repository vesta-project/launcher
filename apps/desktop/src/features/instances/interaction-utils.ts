/** Select-all affects only the filtered scope, retaining selections outside it. */
export function selectVisible(
  selected: string[],
  visible: string[],
  on: boolean,
): string[] {
  const scope = new Set(visible);
  return on
    ? [...new Set([...selected, ...visible])]
    : selected.filter((id) => !scope.has(id));
}
export type LogLevel =
  | "INFO"
  | "WARN"
  | "ERROR"
  | "DEBUG"
  | "FATAL"
  | "UNKNOWN";
export interface ParsedLog {
  id: number;
  timestamp: string;
  level: LogLevel;
  thread: string;
  message: string;
  raw: string;
}
const PARSED_LEVELS: readonly LogLevel[] = ["INFO", "WARN", "ERROR", "DEBUG", "FATAL"];
/** Spellings other loggers use for the same levels (java.util.logging, BungeeCord). */
const LEVEL_ALIASES: Record<string, LogLevel> = { WARNING: "WARN", SEVERE: "ERROR", FINE: "DEBUG" };
const TIME = /\d{1,2}:\d{2}:\d{2}/;

interface LogHeader { pattern: RegExp; time: number; thread?: number; level: number; message: number }
/**
 * Header shapes, tried in order:
 * - log4j (vanilla, Fabric, Forge, NeoForge): `[12:00:00] [Server thread/INFO]: msg`, also with
 *   millis or a date (`[21Nov2026 12:00:00.123]`) and a logger tag (`[minecraft/Main]`).
 * - Paper, Spigot, Purpur, Velocity: `[12:00:00 INFO]: msg`. Velocity plugins add `[plugin]`.
 * - BungeeCord: `12:00:00 [INFO] msg`.
 */
const LOG_HEADERS: readonly LogHeader[] = [
  { pattern: /^\[([^\]]*)\]\s+\[([^\]]+)\/([A-Za-z]+)\](?:\s+\[[^\]]*\])?:\s?(.*)$/s, time: 1, thread: 2, level: 3, message: 4 },
  { pattern: /^\[(\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?)\s+([A-Za-z]+)\](?:\s+\[[^\]]*\])?:?\s?(.*)$/s, time: 1, level: 2, message: 3 },
  { pattern: /^(\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?)\s+\[([A-Za-z]+)\]:?\s?(.*)$/s, time: 1, level: 2, message: 3 },
];

function logLevel(value: string): LogLevel {
  const upper = value.toUpperCase();
  const level = LEVEL_ALIASES[upper] ?? (upper as LogLevel);
  return PARSED_LEVELS.includes(level) ? level : "UNKNOWN";
}

/**
 * Splits a line into time, thread, level and message for the common Minecraft client and server
 * log formats. Anything else (stack traces, wrapped output) keeps its raw text as the message with
 * no time, so the viewer folds it into the entry above.
 */
export function parseLog(raw: string, id: number): ParsedLog {
  for (const header of LOG_HEADERS) {
    const match = raw.match(header.pattern);
    const time = match?.[header.time].match(TIME)?.[0];
    if (!match || !time) continue;
    return {
      id,
      timestamp: time.length === 7 ? `0${time}` : time,
      thread: header.thread ? match[header.thread] : "",
      level: logLevel(match[header.level]),
      message: match[header.message],
      raw,
    };
  }
  return { id, timestamp: "", thread: "", level: "UNKNOWN", message: raw, raw };
}
export function matchesLog(line: ParsedLog, levels: string[], query: string) {
  return (
    (line.level === "UNKNOWN" ||
      levels.includes(line.level === "FATAL" ? "ERROR" : line.level)) &&
    line.raw.toLowerCase().includes(query.toLowerCase())
  );
}
