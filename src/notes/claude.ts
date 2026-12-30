// The Claude client, apart from adapters.ts because importing it loads the Claude
// Agent SDK. Import it only where a model call may follow.
export { ClaudeCodeProvider } from "./adapters/claude-code.ts";
