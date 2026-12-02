// Child process for the migration crash gate: runs `know migrate apply` and kills itself with
// SIGKILL after the Nth journaled operation (counted across entries). argv: root killAt
import { run } from "../../src/know/cli.ts";
import { harness } from "./migrate.ts";

const [root, killAt] = process.argv.slice(2) as [string, string];
let n = 0;
const h = harness(root, { thin: ["ledger-habits"] }, {
  onApplyStep: () => {
    if (n++ === Number(killAt)) process.kill(process.pid, "SIGKILL");
  },
});
process.exitCode = await run(["migrate", "apply"], h);
