// Where notes live in the vault.
export const RESOURCES_DIR = "30-resources";
export const AREAS_DIR = "20-areas";
export const PROJECTS_DIR = "10-projects";
/** The folders whose notes a capture can be filed under, and what each holds. */
export const TARGET_DIRS: readonly [string, "area" | "project"][] = [[AREAS_DIR, "area"], [PROJECTS_DIR, "project"]];
/** Machine folders no reader may see. */
export const READ_EXCLUDED = ["control", ".state", "node_modules"];
