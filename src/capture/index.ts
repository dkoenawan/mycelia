// What code outside src/capture may use of it: a channel in this repository saves
// a capture and reads what became of it. Every other channel runs the
// `mycelia capture` commands. Nothing else in src/capture/ may be imported (ESLint).
export { captureCore } from "./core.ts";
export { save, status } from "./application/use-cases.ts";
export type { NewCapture } from "./domain/capture.ts";
