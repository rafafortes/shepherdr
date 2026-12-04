import { definePlugin } from '../../server/plugin-api.ts'

export default definePlugin({ name: 'merge-log', about: "The live output of a merge gate or pre-flight: one window of it, read only, in the task's side panel" })
