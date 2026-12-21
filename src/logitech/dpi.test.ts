import assert from "node:assert/strict";
import test from "node:test";
import { snapDpi } from "./dpi.js";

const options = [100, 200, 400, 800, 1600, 3200];

test("a requested DPI rounds to the nearest advertised value", () => {
  assert.equal(snapDpi(options, 750), 800);
  assert.equal(snapDpi(options, 50), 100);
  assert.equal(snapDpi(options, 9000), 3200);
});

test("a small step that would round back to the current DPI moves to the next value instead", () => {
  assert.equal(snapDpi(options, 1610, 1600), 3200);
  assert.equal(snapDpi(options, 1590, 1600), 800);
  assert.equal(snapDpi(options, 1600, 1600), 1600);
  assert.equal(snapDpi(options, 3210, 3200), 3200);
});

test("an empty list leaves the request alone", () => {
  assert.equal(snapDpi([], 1234, 800), 1234);
});
