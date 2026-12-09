import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_IMPORT_LIMITS, validateCsvImport } from "../dist/import-validator.js";

test("validates and normalizes all supported transport record types", () => {
  const examples = [
    {
      kind: "vehicle",
      csv: "vehicle_id,registration,make,model,capacity,status\nv-1,ab 123,Volvo,7900,42,active",
      expected: { vehicle_id: "v-1", registration: "AB 123", make: "Volvo", model: "7900", capacity: 42, status: "active" },
    },
    {
      kind: "route",
      csv: "route_id,name,origin,destination,distance_km,active\nr-1,North,Oslo,Bergen,465.5,true",
      expected: { route_id: "r-1", name: "North", origin: "Oslo", destination: "Bergen", distance_km: 465.5, active: true },
    },
    {
      kind: "shipment",
      csv: "shipment_id,route_id,vehicle_id,reference,weight_kg,status\ns-1,r-1,v-1,REF-9,12.75,in_transit",
      expected: { shipment_id: "s-1", route_id: "r-1", vehicle_id: "v-1", reference: "REF-9", weight_kg: 12.75, status: "in_transit" },
    },
    {
      kind: "stop",
      csv: "stop_id,route_id,sequence,location,planned_arrival\nst-1,r-1,1,Central,2026-04-12T10:30:00Z",
      expected: { stop_id: "st-1", route_id: "r-1", sequence: 1, location: "Central", planned_arrival: "2026-04-12T10:30:00Z" },
    },
  ];

  for (const example of examples) {
    const report = validateCsvImport(example.kind, example.csv);
    assert.equal(report.valid, true);
    assert.equal(report.accepted, 1);
    assert.equal(report.rejected, 0);
    assert.deepEqual(report.records, [example.expected]);
  }
});

test("parses escaped quotes, commas, CRLF, and newlines inside quoted fields", () => {
  const csv = [
    "vehicle_id,registration,make,model,capacity,status",
    'v-1,AB1,"ACME, ""Transit""","Model',
    'X",8,active',
  ].join("\r\n");
  const report = validateCsvImport("vehicle", csv);
  assert.equal(report.valid, true);
  assert.equal(report.records[0].make, 'ACME, "Transit"');
  assert.equal(report.records[0].model, "Model\nX");
});

test("reports physical start lines after quoted newlines", () => {
  const csv = [
    "vehicle_id,registration,make,model,capacity,status",
    'v-1,AB1,Maker,"Model',
    'X",8,active',
    "v-2,AB2,Maker,Bus,0,active",
  ].join("\n");
  const report = validateCsvImport("vehicle", csv);
  assert.equal(report.diagnostics[0].row, 4);
});

test("returns stable row-level diagnostics and rejects duplicates", () => {
  const csv = [
    "vehicle_id,registration,make,model,capacity,status",
    "v-1,AB1,Maker,Bus,8,active",
    "v-2,AB2,Maker,Bus,0,unknown",
    "v-1,AB3,Maker,Bus,9,active",
  ].join("\n");
  const report = validateCsvImport("vehicle", csv);
  assert.equal(report.valid, false);
  assert.equal(report.rowsRead, 3);
  assert.equal(report.accepted, 1);
  assert.equal(report.rejected, 2);
  assert.deepEqual(
    report.diagnostics.map(({ row, column, code }) => ({ row, column, code })),
    [
      { row: 3, column: "capacity", code: "invalid_integer" },
      { row: 3, column: "status", code: "invalid_value" },
      { row: 4, column: "vehicle_id", code: "duplicate_id" },
    ],
  );
  assert.deepEqual(report, validateCsvImport("vehicle", csv));
});

test("enforces exact headers, field counts, and CSV quoting", () => {
  const wrongHeader = validateCsvImport("route", "route_id,name,origin,destination,distance_km\nr-1,Name,A,B,10");
  assert.equal(wrongHeader.diagnostics.some((item) => item.code === "missing_column"), true);
  assert.equal(wrongHeader.accepted, 0);

  const wrongColumns = validateCsvImport(
    "vehicle",
    "vehicle_id,registration,make,model,capacity,status\nv-1,AB1,Maker,Bus,8,active,extra",
  );
  assert.equal(wrongColumns.diagnostics[0].code, "column_count_mismatch");
  assert.equal(wrongColumns.diagnostics[0].row, 2);

  const unclosed = validateCsvImport("vehicle", 'vehicle_id,registration,make,model,capacity,status\nv-1,AB1,"Maker,Bus,8,active');
  assert.equal(unclosed.diagnostics.some((item) => item.code === "unclosed_quote"), true);
  assert.equal(unclosed.accepted, 0);
});

test("enforces byte, row, field, and diagnostic limits", () => {
  const bytes = validateCsvImport("vehicle", "a,b,c", { maxBytes: 2 });
  assert.equal(bytes.diagnostics[0].code, "max_bytes_exceeded");

  const rows = validateCsvImport(
    "vehicle",
    "vehicle_id,registration,make,model,capacity,status\nv-1,AB1,M,Bus,8,active\nv-2,AB2,M,Bus,9,active",
    { maxRows: 1 },
  );
  assert.equal(rows.rowsRead, 2);
  assert.equal(rows.accepted, 1);
  assert.equal(rows.rejected, 1);
  assert.equal(rows.diagnostics[0].code, "max_rows_exceeded");

  const fields = validateCsvImport(
    "vehicle",
    "vehicle_id,registration,make,model,capacity,status\nv-1,AB1,Long,Bus,8,active",
    { maxFieldChars: 3 },
  );
  assert.equal(fields.diagnostics[0].code, "max_field_chars_exceeded");
  assert.equal(fields.accepted, 0);

  const diagnostics = validateCsvImport(
    "vehicle",
    "vehicle_id,registration,make,model,capacity,status\nv-1,,,,,",
    { maxDiagnostics: 1 },
  );
  assert.equal(diagnostics.diagnostics.length, 1);
  assert.equal(diagnostics.diagnosticsTruncated, true);
  assert.throws(() => validateCsvImport("vehicle", "", { maxRows: 0 }), RangeError);
  assert.ok(DEFAULT_IMPORT_LIMITS.maxBytes > 0);
});

test("validates domain-specific numeric, enum, boolean, endpoint, and datetime values", () => {
  const invalidRoute = validateCsvImport("route", "route_id,name,origin,destination,distance_km,active\nr-1,Loop,A,a,-1,yes");
  assert.deepEqual(
    invalidRoute.diagnostics.map((item) => item.code),
    ["invalid_boolean", "same_route_endpoint", "invalid_number"],
  );

  const invalidStop = validateCsvImport("stop", "stop_id,route_id,sequence,location,planned_arrival\nst-1,r-1,0,Depot,2026-02-30T25:00:00Z");
  assert.deepEqual(
    invalidStop.diagnostics.map((item) => item.code),
    ["invalid_datetime", "invalid_integer"],
  );
  const invalidCalendarDay = validateCsvImport("stop", "stop_id,route_id,sequence,location,planned_arrival\nst-1,r-1,1,Depot,2026-02-30T12:00:00Z");
  assert.equal(invalidCalendarDay.diagnostics[0].code, "invalid_datetime");
});
