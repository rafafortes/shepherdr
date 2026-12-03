// A task's id as a button that opens it: the Limits & usage tab names the tasks running on a provider, the Queue tab every task that waits.
import { openTask } from './kernel.ts'

export function TaskButton({ id }: { id: string }) {
  return (
    <button type="button" onClick={() => openTask(id)} className="press-dim mr-1 rounded-row font-medium text-accent hover:underline">
      {id}
    </button>
  )
}
