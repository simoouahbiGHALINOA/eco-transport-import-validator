export type ImportKind = "vehicle" | "route" | "shipment" | "stop";

export interface VehicleRecord {
  vehicle_id: string;
  registration: string;
  make: string;
  model: string;
  capacity: number;
  status: "active" | "inactive" | "maintenance";
}

export interface RouteRecord {
  route_id: string;
  name: string;
  origin: string;
  destination: string;
  distance_km: number;
  active: boolean;
}

export interface ShipmentRecord {
  shipment_id: string;
  route_id: string;
  vehicle_id: string;
  reference: string;
  weight_kg: number;
  status: "planned" | "in_transit" | "delivered" | "cancelled";
}

export interface StopRecord {
  stop_id: string;
  route_id: string;
  sequence: number;
  location: string;
  planned_arrival: string;
}

export type ImportRecord = VehicleRecord | RouteRecord | ShipmentRecord | StopRecord;

export interface Diagnostic {
  row: number;
  column: string | null;
  code: string;
  message: string;
}

export interface ImportReport {
  kind: ImportKind;
  valid: boolean;
  inputBytes: number;
  rowsRead: number;
  accepted: number;
  rejected: number;
  diagnosticsTruncated: boolean;
  diagnostics: Diagnostic[];
  records: ImportRecord[];
}

export interface ImportLimits {
  maxBytes: number;
  maxRows: number;
  maxFieldChars: number;
  maxDiagnostics: number;
}

export const DEFAULT_IMPORT_LIMITS: Readonly<ImportLimits> = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxRows: 10_000,
  maxFieldChars: 16_384,
  maxDiagnostics: 1_000,
});

export const IMPORT_HEADERS: Readonly<Record<ImportKind, readonly string[]>> = Object.freeze({
  vehicle: ["vehicle_id", "registration", "make", "model", "capacity", "status"],
  route: ["route_id", "name", "origin", "destination", "distance_km", "active"],
  shipment: ["shipment_id", "route_id", "vehicle_id", "reference", "weight_kg", "status"],
  stop: ["stop_id", "route_id", "sequence", "location", "planned_arrival"],
});

interface CsvRow {
  line: number;
  cells: string[];
  malformed: boolean;
}

interface ParseResult {
  rows: CsvRow[];
  diagnostics: Diagnostic[];
  diagnosticsTruncated: boolean;
  dataRowsRead: number;
}

type RowParser = (cells: Record<string, string>, row: number, add: (diagnostic: Diagnostic) => void) => ImportRecord;

const rowParsers: Record<ImportKind, RowParser> = {
  vehicle(cells, row, add): VehicleRecord {
    const vehicleId = requiredText(cells, "vehicle_id", row, add);
    const registration = requiredText(cells, "registration", row, add).toUpperCase();
    const make = requiredText(cells, "make", row, add);
    const model = requiredText(cells, "model", row, add);
    const capacity = positiveInteger(cells, "capacity", row, add);
    const status = oneOf(cells, "status", ["active", "inactive", "maintenance"] as const, row, add);
    return { vehicle_id: vehicleId, registration, make, model, capacity, status };
  },
  route(cells, row, add): RouteRecord {
    const routeId = requiredText(cells, "route_id", row, add);
    const name = requiredText(cells, "name", row, add);
    const origin = requiredText(cells, "origin", row, add);
    const destination = requiredText(cells, "destination", row, add);
    if (origin && destination && origin.toLocaleLowerCase("en") === destination.toLocaleLowerCase("en")) {
      add({ row, column: "destination", code: "same_route_endpoint", message: "origin and destination must differ" });
    }
    const distance = positiveNumber(cells, "distance_km", row, add);
    const active = booleanValue(cells, "active", row, add);
    return { route_id: routeId, name, origin, destination, distance_km: distance, active };
  },
  shipment(cells, row, add): ShipmentRecord {
    const shipmentId = requiredText(cells, "shipment_id", row, add);
    const routeId = requiredText(cells, "route_id", row, add);
    const vehicleId = requiredText(cells, "vehicle_id", row, add);
    const reference = requiredText(cells, "reference", row, add);
    const weight = positiveNumber(cells, "weight_kg", row, add);
    const status = oneOf(cells, "status", ["planned", "in_transit", "delivered", "cancelled"] as const, row, add);
    return { shipment_id: shipmentId, route_id: routeId, vehicle_id: vehicleId, reference, weight_kg: weight, status };
  },
  stop(cells, row, add): StopRecord {
    const stopId = requiredText(cells, "stop_id", row, add);
    const routeId = requiredText(cells, "route_id", row, add);
    const sequence = positiveInteger(cells, "sequence", row, add);
    const location = requiredText(cells, "location", row, add);
    const plannedArrival = requiredText(cells, "planned_arrival", row, add);
    if (plannedArrival && !isIsoDateTime(plannedArrival)) {
      add({
        row,
        column: "planned_arrival",
        code: "invalid_datetime",
        message: "planned_arrival must be a valid ISO 8601 date-time with a timezone",
      });
    }
    return { stop_id: stopId, route_id: routeId, sequence, location, planned_arrival: plannedArrival };
  },
};

function requiredText(
  cells: Record<string, string>,
  column: string,
  row: number,
  add: (diagnostic: Diagnostic) => void,
): string {
  const value = (cells[column] ?? "").trim();
  if (!value) add({ row, column, code: "required", message: `${column} is required` });
  return value;
}

function positiveInteger(
  cells: Record<string, string>,
  column: string,
  row: number,
  add: (diagnostic: Diagnostic) => void,
): number {
  const value = cells[column]?.trim() ?? "";
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    add({ row, column, code: "invalid_integer", message: `${column} must be a positive safe integer` });
    return 0;
  }
  return Number(value);
}

function positiveNumber(
  cells: Record<string, string>,
  column: string,
  row: number,
  add: (diagnostic: Diagnostic) => void,
): number {
  const value = cells[column]?.trim() ?? "";
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)) || Number(value) <= 0) {
    add({ row, column, code: "invalid_number", message: `${column} must be a finite positive number` });
    return 0;
  }
  return Number(value);
}

function oneOf<const T extends readonly string[]>(
  cells: Record<string, string>,
  column: string,
  allowed: T,
  row: number,
  add: (diagnostic: Diagnostic) => void,
): T[number] {
  const value = (cells[column] ?? "").trim().toLowerCase();
  if (!(allowed as readonly string[]).includes(value)) {
    add({ row, column, code: "invalid_value", message: `${column} must be one of: ${allowed.join(", ")}` });
    return allowed[0];
  }
  return value as T[number];
}

function booleanValue(
  cells: Record<string, string>,
  column: string,
  row: number,
  add: (diagnostic: Diagnostic) => void,
): boolean {
  const value = (cells[column] ?? "").trim().toLowerCase();
  if (value !== "true" && value !== "false") {
    add({ row, column, code: "invalid_boolean", message: `${column} must be true or false` });
    return false;
  }
  return value === "true";
}

function isIsoDateTime(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = Number(match[9] ?? 0);
  const offsetMinute = Number(match[10] ?? 0);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59 ||
    offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)
  ) return false;
  return Number.isFinite(Date.parse(value));
}

function parseCsv(source: string, maxRows: number, maxDiagnostics: number): ParseResult {
  const rows: CsvRow[] = [];
  const diagnostics: Diagnostic[] = [];
  let cells: string[] = [];
  let field = "";
  let line = 1;
  let rowLine = 1;
  let inQuotes = false;
  let afterQuote = false;
  let malformed = false;
  let recordStarted = false;
  let totalRows = 0;
  let diagnosticsTruncated = false;

  const finishField = (): void => {
    cells.push(field);
    field = "";
    afterQuote = false;
  };
  const finishRow = (): void => {
    finishField();
    if (cells.length !== 1 || cells[0].trim() !== "") {
      if (rows.length < maxRows + 2) rows.push({ line: rowLine, cells, malformed });
      totalRows += 1;
    }
    cells = [];
    rowLine = line + 1;
    malformed = false;
    recordStarted = false;
  };
  const report = (code: string, message: string): void => {
    if (diagnostics.length < maxDiagnostics) diagnostics.push({ row: rowLine, column: null, code, message });
    else diagnosticsTruncated = true;
    malformed = true;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (inQuotes) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else if (character === "\r" || character === "\n") {
        field += "\n";
        if (character === "\r" && source[index + 1] === "\n") index += 1;
        line += 1;
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") {
        finishField();
        recordStarted = true;
      } else if (character === "\r" || character === "\n") {
        finishRow();
        if (character === "\r" && source[index + 1] === "\n") index += 1;
        line += 1;
        rowLine = line;
      } else {
        report("unexpected_character_after_quote", "only a comma or newline may follow a closing quote");
        field += character;
        afterQuote = false;
      }
      continue;
    }

    if (character === '"') {
      if (field.length === 0) {
        inQuotes = true;
        recordStarted = true;
      } else {
        report("unexpected_quote", "a quoted field must begin with a quote");
        field += character;
      }
    } else if (character === ",") {
      finishField();
      recordStarted = true;
    } else if (character === "\r" || character === "\n") {
      if (recordStarted || cells.length > 0 || field.length > 0) finishRow();
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      line += 1;
      rowLine = line;
    } else {
      field += character;
      if (character.trim() !== "") recordStarted = true;
    }
  }

  if (inQuotes) report("unclosed_quote", "quoted field is not closed before the end of the file");
  if (recordStarted || cells.length > 0 || field.length > 0 || afterQuote || malformed) finishRow();
  return { rows, diagnostics, diagnosticsTruncated, dataRowsRead: Math.max(0, totalRows - 1) };
}

function compareDiagnostics(left: Diagnostic, right: Diagnostic): number {
  if (left.row !== right.row) return left.row - right.row;
  const leftColumn = left.column ?? "";
  const rightColumn = right.column ?? "";
  if (leftColumn < rightColumn) return -1;
  if (leftColumn > rightColumn) return 1;
  if (left.code < right.code) return -1;
  if (left.code > right.code) return 1;
  return 0;
}

function getRecordId(kind: ImportKind, record: ImportRecord): string {
  if (kind === "vehicle" && "vehicle_id" in record) return record.vehicle_id;
  if (kind === "route" && "route_id" in record) return record.route_id;
  if (kind === "shipment" && "shipment_id" in record) return record.shipment_id;
  if (kind === "stop" && "stop_id" in record) return record.stop_id;
  throw new TypeError(`record does not match import kind ${kind}`);
}

export function validateCsvImport(
  kind: ImportKind,
  source: string,
  options: Partial<ImportLimits> = {},
): ImportReport {
  const limits = { ...DEFAULT_IMPORT_LIMITS, ...options };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive safe integer`);
  }

  const diagnostics: Diagnostic[] = [];
  let diagnosticsTruncated = false;
  let diagnosticsGenerated = 0;
  const add = (diagnostic: Diagnostic): void => {
    diagnosticsGenerated += 1;
    if (diagnostics.length < limits.maxDiagnostics) diagnostics.push(diagnostic);
    else diagnosticsTruncated = true;
  };
  const inputBytes = Buffer.byteLength(source, "utf8");
  const records: ImportRecord[] = [];
  if (inputBytes > limits.maxBytes) {
    add({ row: 1, column: null, code: "max_bytes_exceeded", message: `input exceeds the ${limits.maxBytes}-byte limit` });
    return { kind, valid: false, inputBytes, rowsRead: 0, accepted: 0, rejected: 0, diagnosticsTruncated, diagnostics, records };
  }

  const parsed = parseCsv(source.replace(/^\uFEFF/, ""), limits.maxRows, limits.maxDiagnostics);
  diagnosticsTruncated = parsed.diagnosticsTruncated;
  for (const diagnostic of parsed.diagnostics) add(diagnostic);
  const headerRow = parsed.rows[0];
  if (!headerRow) {
    add({ row: 1, column: null, code: "missing_header", message: "CSV must include a header row" });
    return { kind, valid: false, inputBytes, rowsRead: 0, accepted: 0, rejected: 0, diagnosticsTruncated, diagnostics: diagnostics.sort(compareDiagnostics), records };
  }

  const headers = headerRow.cells.map((header) => header.trim());
  const expectedHeaders = IMPORT_HEADERS[kind];
  const duplicatedHeaders = new Set<string>();
  const seenHeaders = new Set<string>();
  for (const header of headers) {
    if (seenHeaders.has(header)) duplicatedHeaders.add(header);
    seenHeaders.add(header);
  }
  for (const header of [...duplicatedHeaders].sort()) {
    add({ row: headerRow.line, column: header, code: "duplicate_header", message: `header ${header} appears more than once` });
  }
  for (const header of expectedHeaders) {
    if (!seenHeaders.has(header)) add({ row: headerRow.line, column: header, code: "missing_column", message: `required column ${header} is missing` });
  }
  for (const header of headers) {
    if (!expectedHeaders.includes(header)) add({ row: headerRow.line, column: header, code: "unknown_column", message: `column ${header || "(blank)"} is not supported` });
  }
  const dataRows = parsed.rows.slice(1);
  if (parsed.dataRowsRead > limits.maxRows) {
    add({
      row: dataRows[limits.maxRows].line,
      column: null,
      code: "max_rows_exceeded",
      message: `input exceeds the ${limits.maxRows}-row limit`,
    });
  }

  const headerIsValid = headers.length === expectedHeaders.length &&
    expectedHeaders.every((header) => seenHeaders.has(header)) &&
    headers.every((header) => expectedHeaders.includes(header)) &&
    duplicatedHeaders.size === 0 &&
    !headerRow.malformed;
  const rowsToValidate = dataRows.slice(0, limits.maxRows);
  const invalidRows = new Set(parsed.diagnostics.map((diagnostic) => diagnostic.row));
  const seenIds = new Map<string, number>();
  const idColumn = `${kind}_id`;
  let accepted = 0;

  if (headerIsValid) {
    for (const csvRow of rowsToValidate) {
      const rowDiagnosticCount = diagnosticsGenerated;
      if (csvRow.malformed || invalidRows.has(csvRow.line)) continue;
      if (csvRow.cells.length !== headers.length) {
        add({
          row: csvRow.line,
          column: null,
          code: "column_count_mismatch",
          message: `expected ${headers.length} fields but found ${csvRow.cells.length}`,
        });
        continue;
      }
      let tooLong = false;
      for (let index = 0; index < csvRow.cells.length; index += 1) {
        if (csvRow.cells[index].length > limits.maxFieldChars) {
          add({
            row: csvRow.line,
            column: headers[index],
            code: "max_field_chars_exceeded",
            message: `${headers[index]} exceeds the ${limits.maxFieldChars}-character limit`,
          });
          tooLong = true;
        }
      }
      if (tooLong) continue;

      const values = Object.fromEntries(headers.map((header, index) => [header, csvRow.cells[index]]));
      const parsedRecord = rowParsers[kind](values, csvRow.line, add);
      if (diagnosticsGenerated !== rowDiagnosticCount) continue;
      const recordId = getRecordId(kind, parsedRecord);
      const previousRow = seenIds.get(recordId);
      if (previousRow !== undefined) {
        add({
          row: csvRow.line,
          column: idColumn,
          code: "duplicate_id",
          message: `${idColumn} duplicates the value first used on row ${previousRow}`,
        });
        continue;
      }
      seenIds.set(recordId, csvRow.line);
      records.push(parsedRecord);
      accepted += 1;
    }
  }

  const rowsRead = parsed.dataRowsRead;
  const rejected = rowsRead - accepted;
  diagnostics.sort(compareDiagnostics);
  return {
    kind,
    valid: diagnostics.length === 0 && accepted === rowsRead,
    inputBytes,
    rowsRead,
    accepted,
    rejected,
    diagnosticsTruncated,
    diagnostics,
    records,
  };
}
