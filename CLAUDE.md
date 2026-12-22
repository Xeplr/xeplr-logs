# @xeplr/logs — map

Process-wide text logger: 5 levels, console always + buffered app/per-run files or a host `store()`
for DB rows, an `onError` sink, email alerts, `requestLogger()` middleware. Used by
`@xeplr/base-apis` and BI's backend. Owns no database, no routes, no env vars, no CLI.

## Where things are
- `index.js` — barrel: `configure`, `createLogger`, `requestLogger`, `purge`, `flush`, `destroy`, `LEVELS`
- `lib/logger.js` — everything. Header comment explains the design (referenceId vs `to`, console unbuffered, level gate first, batching). Key pieces:
  - `_config` defaults + `configure()` (merges; can be called again at runtime)
  - `_write()` — the one path every line takes: decide destinations → console → push raw record to `_buffer` → `_sendAlert()` → `_notifySink()`
  - `flush()` / `_arm()` / `_drain()` — batching; `_drain()` groups by file (`appendFile`) and calls `_config.store(rows)` for `to:'db'`
  - `createLogger()` — returns `{ debug, info, important, error, critical, isEnabled, trace, span, for, referenceId }`
  - `requestLogger()` — reads `x-reference-id` / `x-session-id`, sets `req.referenceId`, `req.sessionId`, `req.log`; logs entry and exit (wraps `res.end`)
  - `purge()` / `_schedulePurge()` / `destroy()`; helpers `_safeRef()`, `_safeJson()`, `_today()`, `_dir()`

## Flow
`log.error(msg, meta, {to})` → `_write()` → level gate (`_consoleMin()`, `_storeMin()`) → destination (`to` | `defaultTo` | `app`) → `console.error` now → `_buffer` → `flush()` after `flushMs` or at `maxBatch` → `_drain()` → `<logDir>/<appName>-<YYYY-MM-DD>.log` | `<logDir>/<appName>.<referenceId>.log` | `store(rows)`.

## To change X, edit Y
- New config option → `_config` defaults AND `configure()` (each option is copied by hand) AND README → `configure()` options
- Where a line goes / degrade rules → `_write()` decision block
- File names or line format (text / `ndjson`) → `_drain()`
- Shape passed to `onError` → `_notifySink()` (keep both `sessionId` and `referenceId`)
- Alert email content → `_sendAlert()`
- Request log lines / status-to-level → `requestLogger()` (its `→` and `←` lines pass `always` to `_write()`: on the console whatever `consoleLevel` says — xeplr-monitor counts requests from `←` and lists running ones from unpaired `→`; keep the formats `→ METHOD url #n` / `⇢ METHOD url #n stream` (once, first write/flushHeaders of a `text/event-stream`) / `← METHOD url status Nms #n`, `n` from `_requestNo`)
- Retention → `purge()` (only `<appName>-*.log` / `<appName>.*.log`, by mtime) and `_schedulePurge()` (hourly)
- New logger method → the object returned by `createLogger()`

## Rules and traps
- State is module-global: one config per process; every `createLogger()` shares it.
- The level gate must stay the first thing in `_write()` — no string building before it. Its one bypass is `always` (the two request lines); do not use it for anything else. `trace()` must stay a straight call when debug is off.
- A log call must never throw: per-call mistakes degrade to console (`_warnOnce`); only `createLogger()` throws for bad config (`to:'db'` without referenceId, unknown `to`).
- Never invent a referenceId in `requestLogger()` — no id means `null`.
- `referenceId` is part of a file name: always go through `_safeRef()`.
- All timers `.unref()`; `purge` is off unless `retentionDays` is set.
- `_dir()` caches the resolved `logDir` on first write, so a later `configure({ logDir })` does not move files already being written.
- `fatalThreshold` is accepted but unused (kept for old callers).

## Test
- `npm test` (`node --test test/*.test.js`). `test/requestLogger.test.js` — a real HTTP server in a child process, production as `createApp` sets it: both request lines on stdout for 2xx/4xx/5xx with the same `#n`, other info lines not; development prints all. Anything else: a scratch script that calls `configure()` + `createLogger()` and awaits `flush()`.
