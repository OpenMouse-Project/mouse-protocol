import assert from "node:assert/strict";
import test from "node:test";
import { VAXEE_COMMAND, VAXEE_REPORT_SIZE, vaxeeDpi, vaxeePollingCode, vaxeePollingRate, vaxeeReply, vaxeeReplyData, vaxeeRequest } from "./index.ts";

test("VAXEE decodes read replies with the Windows report-ID prefix", () => {
  const request = vaxeeRequest(VAXEE_COMMAND.dpiValue, 3, [2, 0x88, 0x13], true);
  assert.equal(request.length, VAXEE_REPORT_SIZE);
  assert.deepEqual([...request.slice(0, 7)], [0xa5, 4, 2, 3, 2, 0x88, 0x13]);

  // Captured from an E1 Wireless on the VXD02 4K receiver:
  // report ID 0x0e, magic 0xa5, command 0x04, read 0x01, length 0x03,
  // then stage, DPI low, DPI high.
  const response = new Uint8Array([0x0e, 0xa5, 4, 1, 3, 2, 0x88, 0x13]);
  assert.equal(vaxeeDpi(response), 5000);
  assert.deepEqual([...vaxeeReplyData(response, VAXEE_COMMAND.dpiValue, 3)], [2, 0x88, 0x13]);
});

test("VAXEE accepts read replies when the platform strips the report ID", () => {
  const response = new Uint8Array([0xa5, 4, 1, 3, 2, 0x88, 0x13]);
  assert.equal(vaxeeDpi(response), 5000);
});

test("VAXEE accepts write acknowledgements and rejects them as read data", () => {
  const ack = new Uint8Array([0x0e, 0xa5, 4, 3, 1, 1]);
  assert.doesNotThrow(() => vaxeeReply(ack, 4, 0));
  assert.throws(() => vaxeeReplyData(ack, 4, 0), /did not return a read reply/);
});

test("VAXEE rejects truncated, mismatched, and invalid reports", () => {
  const truncated = new Uint8Array([0x0e, 0xa5, 4, 1, 3, 2]);
  assert.throws(() => vaxeeReply(truncated, 4, 3), /Truncated/);
  assert.throws(() => vaxeeReply(new Uint8Array([0xa5, 7, 1, 1, 1, 0]), 4, 1));
  assert.throws(() => vaxeeReply(new Uint8Array([0xa5, 4, 2, 1, 1, 0]), 4, 1));
  assert.throws(() => vaxeeReply(new Uint8Array([0xa5, 4, 3]), 4, 0), /Truncated/);
  assert.throws(() => vaxeeRequest(4, 1, [256]));
  assert.equal(vaxeePollingRate(vaxeePollingCode(4000)), 4000);
  assert.throws(() => vaxeePollingCode(125));
});
