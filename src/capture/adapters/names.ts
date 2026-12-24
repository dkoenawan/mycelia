// A capture's ID and its filename. The core's own captures are `<id>.md`; a
// file dropped in the folder by hand keeps its extension in its ID unless it is .md.
import { CAPTURE_DIR } from "../../ingest/capture.ts";

export { CAPTURE_DIR };

export function idOf(name: string): string {
  return name.toLowerCase().endsWith(".md") ? name.slice(0, -3) : name;
}
