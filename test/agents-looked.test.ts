// The agents are not looked at until the look at herdr that start() began has ended. Until then no agent is known and each
// one reads gone, a working one too, so what counts the working agents (the caps a held task waits on) waits for it:
// a release before it started tasks past a space's cap at each start of the server (2.0.99).
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('agents-looked')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
const { Agents } = await import('../server/live/agents.ts')

describe('whether the agents were looked at', () => {
  test('a store that was never started reads looked at: nothing looks, so nothing waits for a look', () => {
    const a = new Agents()
    try {
      expect(a.looked).toBe(true)
    } finally {
      a.stop()
    }
  })

  test('start() leaves them not looked at until its first look has ended, also when herdr does not answer', async () => {
    const a = new Agents()
    try {
      a.start()
      // the look is on its way: herdr has not answered yet
      expect(a.looked).toBe(false)
      for (let i = 0; i < 250 && !a.looked; i++) await Bun.sleep(20)
      expect(a.looked).toBe(true)
      // no herdr at this socket: the look ended by failing, and that is said as before
      expect(a.reachable).toBe(false)
    } finally {
      a.stop()
    }
  })
})
