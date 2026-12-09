# Architecture

## Components

- **CSV parser** — handles UTF-8 input, optional BOM, CRLF/LF, escaped quotes, and embedded newlines. It preserves the starting physical line for each row and reports malformed quoting.
- **Contract validation** — four strict, typed row parsers validate the exact required header set, required text, numeric and boolean values, enumerations, date-times, and per-file unique identifiers.
- **Report builder** — collects stable diagnostics (`row`, `column`, `code`, `message`), sorts them by row/column/code, and returns a deterministic summary plus only accepted records. No current time, random identifier, or input mutation enters the report.
- **HTTP adapter** — exposes `/health` and bounded `text/csv` POST routes for each record kind. It maps valid reports to HTTP 200, invalid reports to 422, unsupported media types to 415, and oversized requests to 413.

## Import flow

```text
HTTP request or library call
            |
            v
  UTF-8 and byte limit
            |
            v
  CSV tokenizer + row locations
            |
            v
  header/row/field/record limits
            |
            v
  typed domain validation
            |
            v
  sorted, deterministic report
```

## Contracts and boundaries

The public library entry point is `src/import-validator.ts`. `validateCsvImport(kind, source, options?)` is synchronous and side-effect free. The default safety limits are exported as `DEFAULT_IMPORT_LIMITS`; callers can override them with positive safe integers.

Each import file is validated as a standalone batch. References such as a shipment's `route_id` and `vehicle_id` are required text values but are not looked up in other imports. Cross-file integrity, persistence, authentication, and commit/rollback behavior are intentionally left to the consuming transport platform.

The Node.js server in `src/server.ts` is a thin adapter around the same library function. It never writes imported data to disk.

## Quality gates

The CI workflow runs the TypeScript compiler in strict mode, ESLint, the built-in Node.js test runner, and a production build. Tests cover each domain schema, CSV quoting and line handling, deterministic error reporting, uniqueness, request handling, and resource boundaries.
