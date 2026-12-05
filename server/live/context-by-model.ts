// The instruction files and the host rules file of a task's agent, by the model it starts on: tasks.contextFilesByModel and
// tasks.hostRulesByModel. Pure parse/format lives in shared/context-by-model.ts; this module keeps the server import path.
export {
  byModel,
  CONTEXT_BY_MODEL_HINT,
  CONTEXT_FILES,
  formatByModel,
  parseContextFilesByModel,
  parseHostRulesByModel,
  RULES_BY_MODEL_HINT,
} from '../../shared/context-by-model.ts'
export type { ByModel, ContextFiles } from '../../shared/context-by-model.ts'
