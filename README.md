# eco-transport-import-validator

Strict, deterministic CSV validation for transport fleet and dispatch imports. The package validates **vehicles, routes, shipments, and stops**, then returns accepted records alongside row- and field-specific diagnostics. It does not write or mutate imported data.

## Requirements

- Node.js 22+
- npm

## Install and verify

```sh
npm ci
npm run check
npm run lint
npm test
npm run build
```

`npm test` builds the TypeScript sources before running the Node.js test suite.

## CSV contracts

Headers are required exactly once (their order may vary); unknown and missing columns are errors. Values are trimmed, CSV quoting follows RFC 4180 conventions, and blank lines are ignored.

| Import endpoint | Required CSV columns | Rules |
| --- | --- | --- |
| `vehicles` | `vehicle_id, registration, make, model, capacity, status` | Positive integer capacity; status is `active`, `inactive`, or `maintenance`; unique ID |
| `routes` | `route_id, name, origin, destination, distance_km, active` | Positive finite distance; distinct endpoints; `active` is `true` or `false`; unique ID |
| `shipments` | `shipment_id, route_id, vehicle_id, reference, weight_kg, status` | Positive finite weight; status is `planned`, `in_transit`, `delivered`, or `cancelled`; unique ID |
| `stops` | `stop_id, route_id, sequence, location, planned_arrival` | Positive integer sequence; ISO 8601 date-time with timezone; unique ID |

The limits are 2 MiB per CSV, 10,000 data rows, 16,384 characters per field, and 1,000 diagnostics. They can be adjusted when calling the library directly.

## HTTP API

Start the local validation service:

```sh
npm start
```

- `GET /health`
- `POST /imports/vehicles`
- `POST /imports/routes`
- `POST /imports/shipments`
- `POST /imports/stops`

Send a CSV body with `Content-Type: text/csv`. Valid imports return HTTP 200; invalid CSV returns HTTP 422 with a deterministic JSON report containing `rowsRead`, `accepted`, `rejected`, `records`, and sorted diagnostics. Oversized requests return HTTP 413.

```sh
curl -X POST http://127.0.0.1:4173/imports/vehicles \
  -H "Content-Type: text/csv" \
  --data-binary @vehicles.csv
```

## Library use

```ts
import { validateCsvImport } from "eco-transport-import-validator";

const report = validateCsvImport("vehicle", csvText);
if (!report.valid) console.error(report.diagnostics);
```

The published starter is built from `src/import-validator.ts`; its output is available in `dist/` after `npm run build`.

## Documentation

- [Architecture and validation flow](docs/architecture.md)
- [Project page](https://simoouahbighalinoa.github.io/eco-transport-import-validator/)

The validator is a local library and HTTP adapter, not a hosted ingestion service. Authentication, storage, and cross-import referential checks belong to the integrating transport system.
