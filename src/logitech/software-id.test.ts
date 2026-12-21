import assert from "node:assert/strict";
import test from "node:test";
import { claimSecondarySoftwareId, SECONDARY_SOFTWARE_ID, secondarySoftwareIdClaimed, withSoftwareId } from "./index.js";

test("a second process can claim its own HID++ software ID", () => {
  assert.equal(secondarySoftwareIdClaimed(), false);
  assert.equal(withSoftwareId(0x1a), 0x15);
  claimSecondarySoftwareId();
  assert.equal(secondarySoftwareIdClaimed(), true);
  assert.equal(withSoftwareId(0x1a), 0x10 | SECONDARY_SOFTWARE_ID);
});
