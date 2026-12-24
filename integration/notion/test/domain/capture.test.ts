// What the connector couldn't read is said in the capture (REQ-012). Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bodyWithOmissions } from "../../src/domain/capture.ts";

test("content that was left out is named after the body", () => {
  assert.equal(bodyWithOmissions({ body: " Text. ", omitted: { image: 2, file: 1 } }), "Text.\n\nLeft out: 1 file, 2 images.");
  assert.equal(bodyWithOmissions({ body: "", omitted: { image: 1 } }), "Left out: 1 image.");
  assert.equal(bodyWithOmissions({ body: "Text.", omitted: {} }), "Text.");
});
