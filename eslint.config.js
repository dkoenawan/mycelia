// ESLint flat config for the TypeScript runners (DES-022, ADR-0007).
import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Node modules that do I/O; banned in a connector's domain/ (D8).
const IO_MODULES = ["fs", "fs/promises", "child_process", "net", "http", "https", "dns", "os", "process", "readline", "worker_threads"]
  .flatMap((m) => [m, `node:${m}`]);
// From integration/<name>/src/**, the repo's src/ is three or more levels up.
const REPO_SRC = "^(\\.\\./){3,}src/";
// From src/<feature>/{domain,application}/*, anything outside the feature is two or more levels up.
const FEATURE_OUT = "^(\\.\\./){2,}";
// The same, but src/notes/index.ts is allowed: the note rules, which load no adapter.
const FEATURE_OUT_EXCEPT_NOTES = `${FEATURE_OUT}(?!notes/index\\.ts$)`;

// The modules under src/ (#99). Another module may use notes only through its three
// entry files, and no module uses another feature; focus is part of goals.
const NOTES_INSIDE = "(^|/)notes/(?!(index|adapters|claude)\\.ts$)";
const NOTES_MESSAGE = "Use src/notes through index.ts, adapters.ts or claude.ts (#99).";
// know holds only its commands, until step 3 of #99.
const ALL_MODULES = ["notes", "capture", "ask", "migrate", "goals", "focus", "know"];
const MAY_USE = { notes: [], ask: [], goals: [], focus: ["goals"], capture: [], migrate: [], know: [] };
// A connector reaches src/ only through lib/, the capture core's entry file and the notes module's.
const CONNECTOR_OUT = `${REPO_SRC}(?!lib/|capture/index\\.ts$|notes/(index|adapters)\\.ts$)`;

/** Ban module specifiers in `import`, `export … from`, `import()` and `import("…")` types alike. */
function restrict({ paths = [], patterns }) {
  const inSelector = (regex) => `/${regex.replaceAll("/", "\\u002F")}/`;
  const everyForm = (source, message) => ["ImportExpression[source.value=X]", "TSImportType[source.value=X]"]
    .map((s) => ({ selector: s.replace("X", () => source), message }));
  return {
    "no-restricted-imports": ["error", { paths, patterns }],
    "no-restricted-syntax": ["error",
      { selector: "ImportExpression[source.type!='Literal']", message: "import() takes a plain string here, so the module rules can check it (#99)." },
      ...paths.flatMap((p) => everyForm(`'${p.name}'`, p.message)),
      ...patterns.flatMap((p) => everyForm(inSelector(p.regex), p.message)),
    ],
  };
}

const ioBan = (message) => IO_MODULES.map((name) => ({ name, message }));

export default tseslint.config(
  { ignores: ["node_modules/", "graphify-out/", "handoff/"] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": [
        "error",
        // node:test's test()/describe() return promises the runner itself tracks.
        { allowForKnownSafeCalls: [{ from: "package", name: ["test", "it", "describe", "suite"], package: "node:test" }] },
      ],
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  {
    // Tests narrow with assert.* and then read the narrowed value defensively.
    files: ["test/**/*.ts", "integration/*/test/**/*.ts"],
    rules: { "@typescript-eslint/no-unnecessary-condition": "off" },
  },
  // Connector layer rule (D8, #21): dependencies point inward. domain/ is pure;
  // application/ sees only domain/; only adapters/ and cli.ts reach the repo's
  // src/. A connector file needs at least three "../" to leave its own src/.
  {
    files: ["integration/*/src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: IO_MODULES.map((name) => ({ name, message: "domain/ is pure: do I/O in an adapter behind a port." })),
        patterns: [
          { regex: "(^|/)(application|adapters)/|(^|/)cli\\.ts$", message: "domain/ may not import application/, adapters/ or cli.ts (D8)." },
          { regex: REPO_SRC, message: "Only adapters/ may import from the repo's src/ (D8)." },
        ],
      }],
    },
  },
  {
    files: ["integration/*/src/application/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { regex: "(^|/)adapters/|(^|/)cli\\.ts$", message: "application/ may not import adapters/ or cli.ts; depend on a port in ports.ts (D8)." },
          { regex: REPO_SRC, message: "Only adapters/ may import from the repo's src/ (D8)." },
        ],
      }],
    },
  },
  // The module rule (#99). It comes before the layer rule: a later block replaces the
  // same rule for the same file, and the layer rule is the stricter one.
  {
    files: ["src/*.ts", "src/lib/**/*.ts"],
    rules: restrict({ patterns: [{ regex: NOTES_INSIDE, message: NOTES_MESSAGE }] }),
  },
  {
    files: ["integration/*/src/{adapters/**/*.ts,cli.ts}"],
    rules: restrict({ patterns: [{ regex: CONNECTOR_OUT, message: "A connector uses src/ only through lib/, capture/index.ts, notes/index.ts and notes/adapters.ts (#99)." }] }),
  },
  ...Object.entries(MAY_USE).map(([module, allowed]) => {
    const banned = ALL_MODULES.filter((m) => m !== module && m !== "notes" && !allowed.includes(m));
    return {
      files: [`src/${module}/**/*.ts`],
      rules: restrict({ patterns: [
        ...(module === "notes" ? [] : [{ regex: NOTES_INSIDE, message: NOTES_MESSAGE }]),
        { regex: `(^|/)(${banned.join("|")})/|^(\\.\\./)+(know|mycelia)\\.ts$`, message: `src/${module} may not import that module; what modules share is in src/notes (#99).` },
      ] }),
    };
  }),
  {
    files: ["src/notes/index.ts"],
    rules: restrict({ patterns: [{ regex: "(^|/)adapters(/|\\.ts$)|(^|/)claude\\.ts$|^\\.\\./", message: "notes/index.ts exports domain/ and application/ only, so importing it loads no adapter (#99)." }] }),
  },
  {
    files: ["src/notes/adapters.ts"],
    rules: restrict({ patterns: [{ regex: "(^|/)claude(-code)?\\.ts$|(^|/)sdk-tools\\.ts$|^\\.\\./", message: "The Claude client is exported by notes/claude.ts only, so that other commands don't load its SDK (#99)." }] }),
  },
  // The same layer rule for src/goals/ (#36, D5), src/capture/ (#95) and src/notes/
  // (#99): domain/ is pure, application/ does no I/O, and only adapters/ and the files
  // beside them reach outside the module (two or more "../" from its domain/ or
  // application/). The one exception: another module's application/ may use notes/index.ts.
  ...["goals", "capture", "notes"].flatMap((feature) => [
    {
      files: [`src/${feature}/domain/**/*.ts`],
      rules: restrict({
        paths: ioBan("domain/ is pure: do I/O in an adapter behind a port."),
        patterns: [
          { regex: "(^|/)(application|adapters)/|(^|/)(cli|core|index|adapters|claude)\\.ts$", message: "domain/ may not import application/, adapters/ or the files beside them (D5)." },
          { regex: FEATURE_OUT, message: `domain/ may not import from outside src/${feature}/ (D5).` },
        ],
      }),
    },
    {
      files: [`src/${feature}/application/**/*.ts`],
      rules: restrict({
        paths: ioBan("application/ does no I/O: depend on a port in ports.ts."),
        patterns: [
          { regex: "(^|/)adapters/|(^|/)(cli|core|adapters|claude)\\.ts$|^\\.\\./index\\.ts$", message: "application/ may not import adapters/ or the files that load them; depend on a port in ports.ts (D5)." },
          feature === "notes"
            ? { regex: `${FEATURE_OUT}|(^|/)index\\.ts$`, message: "src/notes/application/ may not import from outside src/notes/, or its own entry files (#99)." }
            : { regex: FEATURE_OUT_EXCEPT_NOTES, message: `application/ may import only notes/index.ts from outside src/${feature}/ (D5, #99).` },
        ],
      }),
    },
  ]),
  {
    files: ["**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
