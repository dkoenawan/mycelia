// The daily note, for the run's summary (DES-018).
import { appendDaily } from "../../lib/daily.ts";
import type { DailyLog } from "../application/ports.ts";

export function dailyLog(root: string): DailyLog {
  return { append: async (date, block) => { await appendDaily(root, date, block, { block: true }); } };
}
