# Plugins

Everything is a plugin: places, coordinators, tasks, chat, reactions, artifacts, terminal, worktree, browser, voice,
health, alerts, keyboard, autopilot are the base ones, in `plugins/<name>/` and named in [plugins.json](../plugins.json).
A task's side panel takes its items from plugins too (`taskPanel`: Terminal from terminal; Files, Diff and Pull request
from worktree; Merge log from merge-log; Browser from browser). A plugin has a `client.tsx` (screen parts it adds to slots) and/or a `server.ts`.

## Your own plugins

Your own plugins live outside the repo, on the main machine, in `~/.shepherdr/plugins/<name>/` (under
`SHEPHERDR_HOME`), the same shape as a base plugin. Updates never touch that folder, and every release takes them in:
save a file there and Shepherdr rebuilds and restarts within seconds; open screens reload themselves.

- **Add one**: a new folder with a `client.tsx` (and a `server.ts` if you like). Its name: lowercase letters, digits
  and dashes, the same as `name` in its `definePlugin`.
- **Change a built-in one**: copy `plugins/<name>/` to `~/.shepherdr/plugins/<name>/` and edit it. Yours replaces the
  built-in one of that name, in its place; the server's own behaviour for that name stays.
- **Turn any off**: Settings → Plugins has a switch for each, built in or yours. They go in `~/.shepherdr/plugins.json`
  (`{ "off": ["voice"] }`), never in the repo's list, so a merge never undoes them.
- **When yours fails**: one that doesn't build is set aside and the rest updates as usual: its last good version runs
  if it had one, else it is left out (a built-in one it replaced comes back). One that throws as the server loads it is
  skipped there; one that throws on the screen stops only its own parts. A line at the top of the screen says so, and
  Settings → Plugins shows the error. Fix the file and it comes back with the next rebuild.
- **The same guard covers every plugin**, built in or yours: a setup that throws leaves the registry as it was, and a
  view or function that throws stops only that plugin's part. Nothing a plugin relies on changed — `definePlugin`, the
  slots, the order they load in and `setupGuarded`'s behaviour are the same; the built-ins simply go through it too.
  If something outside every plugin breaks the screen itself, a small card with Reload takes over instead of a blank
  screen; when the same break takes three tries (the first, then two reloads), the card also says to restart Shepherdr
  from herdr. A break much later starts a fresh count.

A hello world, `~/.shepherdr/plugins/hello/client.tsx`:

```tsx
import { definePlugin, useSnap } from '@client/kernel.ts'

function Hello() {
  const snap = useSnap()
  return <div className="bg-bubble px-4 py-1.5 text-center text-[0.8125rem]">Hello: {snap?.tasks.length ?? 0} tasks</div>
}

export default definePlugin({
  name: 'hello',
  setup(reg) {
    reg.topBars.push(Hello)
  },
})
```

and, if it has a server part, `~/.shepherdr/plugins/hello/server.ts`:

```ts
import { definePlugin } from '../../server/plugin-api.ts'

export default definePlugin({ name: 'hello', about: 'Says hello at the top of the screen' })
```

Imports: `@client/…` (the screen's kernel and pieces, `src/`), `@shared/…` (types), `@plugins/<name>/…` (another
plugin's parts: yours where you replaced it, so every plugin gets the same one), and the packages Shepherdr has
(React, clsx, Heroicons). A plugin folder sits where a base one does, so a base plugin's relative imports
(`../../server/plugin-api.ts`) work in a copy too.

**A theme.** There is no theme slot: Shepherdr's colours are CSS variables on `:root` (light) and
`:root[data-theme=dark]` in `src/styles.css` (`--bg`, `--fg`, `--accent` and the rest), so a plugin sets its own by
rendering a `<style>` from the `overlays` slot:

```tsx
import { definePlugin } from '@client/kernel.ts'

const css = ':root{--accent:#2563eb} :root[data-theme=dark]{--accent:#60a5fa}'

export default definePlugin({
  name: 'blue',
  setup(reg) {
    reg.overlays.push(() => <style>{css}</style>)
  },
})
```

**The contract.** `definePlugin` (the screen's in `src/kernel.ts`, the server's in `server/plugin-api.ts`) and the
slots below are public: plugins outside the repo rely on them, so they change only with care.

- `setup(reg)` gets the registry of slots (`Registry` in `src/kernel.ts`, each one documented there):
  - views: `reg.views.places`, `placesMenu` (the sidebar header's buttons), `chat`, `needs` (everything waiting on you),
    `tasks`, `artifacts`, `artifact` (one in a split view's pane), `tasksMenu`, `taskActions` (a task's own menu items,
    in its row's ⋯ and its chat's), `settings`, `search` (one each; the last plugin to set one wins)
  - chats: `messageParts`, `messageEdge` (under and on a message's bubble), `chatTail` (after the messages),
    `chatBody` (replaces a chat's body while its `when` holds). A `Message.who` is `'you'`, `'agent'` or `'peer'`
    (another agent's message, with `peer`: the name it declared, its pane, its space or task); a plugin that only
    knows the first two should treat `'peer'` as not the human's
  - headers and menus: `placeHeader`, `placeMark`, `placeMenu` (a coordinator's), `agentHeader`, `agentMenu` (a task's)
  - the composer: `composerAbove`, `composerLive`, `composerSettings`, `composerIdle`, `composerPlus`, `composerMic`
    (unchanged). The base chat shows launch controls inside its + popup; attachment menu contributions still
    use `composerSettings`. Model/effort changes use `restart-info` and `restart`; legacy `model`/`effort` actions
    return a restart-required error rather than claim an unapplied change. `Chat.agent` is optional launch metadata,
    not telemetry of terminal changes.
  - the screen: `taskPanel` (side panel items), `overlays`, `topBars`, `tasksFooter`, `keys` (keyboard handlers)
  - the lists show what their chips hold, `listView(ui, snap)`: `needs`, `tasks`, `artifacts` and `tasksMenu` still get
    the place picked (`placeId`, `place`), and `tasksFooter` also gets the `list` shown. `snap.needs` is everything
    waiting on the human, oldest first, each once: a count drawn from it always matches the Needs you list it sits on.
    `counts` keeps its legacy totals and adds `need`, `ready`, `ownNeed` and `ownReady` for separate categories.
    `Snapshot.attentionRequests` lists the original unanswered request IDs by chat, kept filled for plugins written for
    it and for machines on an older version; read `needs` instead, which is what the screen draws. Forwarded copies
    never add to counts
  - Settings: `settingsPages` (a page under This device), `settingActions`. A page of core Settings is opened by its name, with
    `openPage(name, level)` from `@client/Settings.tsx`; a name that was a page and is now a tab keeps working: `Limits`
    opens the Limits & usage tab of Models at the level asked for, and `Queue` (also `Waiting`) its Queue tab
    (`ui.settings.tab` names the tab shown)
  - items with an `order` are sorted by it; base plugins space theirs out (10, 20, …), so yours can fit between.
- Hooks and actions from `@client/kernel.ts`: `useSnap()` (the server's data: places, tasks, artifacts, settings),
  `useUI()` and `setUI()` (what is on screen), `useStore()`, `getState()`, `act()` (send an action to the server),
  `subscribeStore()` (the store's own notifications, for a test that counts redraws), `has(name)` (is a plugin on),
  and helpers such as `openTask`, `goPlace`, `placeOf`, `taskOf`.
- `Snapshot.rev` is added to the snapshot's public shape: the server's revision. A change advances it; the 30-second
  heartbeat keeps it when the snapshot's bytes are the same, so a heartbeat keeps the last snapshot's object identity
  and nothing that reads `useSnap()` redraws. Keep every other snapshot field as it is; a source that sends no revision
  is treated as always new. It is not a task's or an artifact's version.
- The server part: `definePlugin({ name, about })`; it runs when the server starts.
