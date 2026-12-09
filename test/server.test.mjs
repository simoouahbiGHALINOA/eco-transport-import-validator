import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../dist/server.js";

test("HTTP API validates imports and returns machine-readable reports", async (t) => {
  const server = createApp();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "ok");

  const valid = await fetch(`${baseUrl}/imports/vehicles`, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: "vehicle_id,registration,make,model,capacity,status\nv-1,AB1,Maker,Bus,8,active",
  });
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).records[0].vehicle_id, "v-1");

  const invalid = await fetch(`${baseUrl}/imports/stops`, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: "stop_id,route_id,sequence,location,planned_arrival\nst-1,r-1,0,Depot,not-a-date",
  });
  assert.equal(invalid.status, 422);
  const report = await invalid.json();
  assert.equal(report.valid, false);
  assert.equal(report.diagnostics.length, 2);

  const unsupportedType = await fetch(`${baseUrl}/imports/routes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(unsupportedType.status, 415);

  const oversized = await fetch(`${baseUrl}/imports/vehicles`, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: "x".repeat(2 * 1024 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);

  const missingRoute = await fetch(`${baseUrl}/imports/unknown`, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: "",
  });
  assert.equal(missingRoute.status, 404);
});
