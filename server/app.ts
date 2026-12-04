// The web server: the screen (built files), the API and the live link. Served on 127.0.0.1 only; it is shared
// privately over the tailnet (tailscale serve), never on a public address.
import type { ServerWebSocket } from 'bun'
import { existsSync, mkdirSync, readFileSync, statSync, watch } from 'node:fs'
import { basename, dirname, join, normalize } from 'node:path'
import { notifies, waiting } from '../shared/alerts.ts'
import { buildId } from '../shared/build.ts'
import { DICTATE_CAP, DICTATE_TOO_LONG } from '../shared/dictate.ts'
import { ATTACH_MAX, fileType, UPLOAD_TOO_LARGE } from '../shared/files.ts'
import type { Action, AddSpace, GateLogAsk, ServerEvent, Snapshot, UpdateStatus, WorktreeAsk } from '../shared/types.ts'
import { frameResponse, wrapPage } from './frame.ts'
import { hostAllowed, refusedHosts } from './hosts.ts'
import { SnapshotRevisions, type Source } from './source.ts'
import { parseGateLogName } from './live/engine/gate-log.ts'
import { span } from './live/media.ts'
import type { Push } from './push.ts'

type Sock =
  /** visible: the screen is on; push: its push subscription, which gets no alerts while the screen is on */
  | { kind: 'live'; chats: string[]; term: string | null; visible: boolean; push: string | null; link?: boolean }
  | { kind: 'voice'; chat: string; bridge?: ReturnType<NonNullable<Source['voice']>> }
  | { kind: 'browser'; task: string; bridge?: ReturnType<NonNullable<Source['browser']>> }

const FONT = join(import.meta.dir, '..', 'node_modules', 'inter-ui', 'variable', 'InterVariable.woff2')
/** the longest a snapshot waits for the one before it (see where `source.on('snapshot')` spaces them) */
const SNAP_MAX = 2000
/** how old a snapshot an alert may read: it only asks what waits and whether the place's Notify lets it through */
const SNAP_FRESH = 1000
/** how long a screen's first socket waits for the warming first snapshot before it builds one on demand; the warm-up
 *  never holds a connection open indefinitely (the screen also drops a silent socket and retries) */
const WARM_CAP = 1000

/**
 * The app's own origin holds the x-shepherdr write capability and all its data, so its pages get their own wall too:
 * only this origin for code, styles, media and API calls (plus data URLs for the browser panel's own frames), and
 * nothing can frame it or turn it into a plugin's host.
 * Artifacts and attachments keep their much stricter sandbox in frame.ts and file()'s siblings; they are not this app.
 * Inline styles are still allowed (React's style props and the libraries' own injected CSS); scripts are not — the
 * theme's first-paint script lives in public/theme.js for that reason.
 */
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  // data: is for the browser panel's streamed frames: it turns a base64 data URL into a Blob before drawing it.
  "connect-src 'self' data:",
  "worker-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'none'",
].join('; ')

export interface AppOptions {
  source: Source
  dist: string
  push?: Push
  port: number
  host?: string
  /** the published names this app answers to besides loopback (app.hosts); read on every request so a change to the
   *  setting takes effect without a restart. Nothing of the operator's host is kept in the repository. */
  hosts?: () => string[]
  /** update.json: how the last update of Shepherdr went, shown on every screen */
  updates?: string
  /** the largest file /api/upload accepts, in bytes; a test injects a small one so an over-cap post needs no 100 MB
   *  body. Everything else uses ATTACH_MAX, the same 100 MB the "Up to 100 MB each" help promises. */
  uploadCap?: number
  /** the first snapshot's slow build, started after the listener binds: /api/version answers while it runs, and the
   *  snapshot routes either wait a moment or say "building" for the caller to retry. Only the live path warms: the
   *  demo path (and every test that builds no warm-up) serves snapshots at once, as before. */
  warmup?: () => unknown
}

export function startApp({ source, dist, push, port, host = '127.0.0.1', hosts = () => [], updates, uploadCap = ATTACH_MAX, warmup }: AppOptions) {
  const live = new Set<ServerWebSocket<Sock>>()
  const send = (ws: ServerWebSocket<Sock>, e: ServerEvent) => ws.send(JSON.stringify(e))

  const calls = new Set<ServerWebSocket<Sock>>()
  /** about to restart for an update: no new voice call starts, so none is cut short */
  let draining = false
  // the build this server serves; a screen on another one reloads (it keeps what you were typing)
  const index = join(dist, 'index.html')
  const build = existsSync(index) ? buildId(readFileSync(index, 'utf8')) : ''
  let update = updates ? readUpdate(updates) : null
  if (updates) {
    mkdirSync(dirname(updates), { recursive: true })
    // the folder, not the file: the file may not be there yet, and it is replaced whole when written
    const w = watch(dirname(updates), (_, name) => {
      if (name !== basename(updates)) return
      const next = readUpdate(updates)
      if (JSON.stringify(next) === JSON.stringify(update)) return
      update = next
      for (const ws of live) send(ws, { type: 'update', update })
    })
    w.unref?.()
  }

  const rewatch = () => {
    const chats = new Set<string>()
    const terms = new Set<string>()
    for (const ws of live) {
      if (ws.data.kind !== 'live') continue
      ws.data.chats.forEach((c) => chats.add(c))
      if (ws.data.term) terms.add(ws.data.term)
    }
    source.watch([...chats], [...terms])
  }

  const timed = <T>(label: string, f: () => T): T => (source.stall ? source.stall.run(label, f) : f())
  let snapTimer: ReturnType<typeof setTimeout> | null = null
  // a snapshot is made synchronously: one that takes 200 ms stops everything else for 200 ms, and with 50 agents changing
  // there is always another one wanted. So the next waits until the work has taken at most a fifth of the time since
  // (what it cost, four times over), never more than SNAP_MAX
  let snapEnd = 0
  let snapCost = 0
  // alerts come in bursts (one per status card); the ones a screen or a previous alert already built are close enough
  let lastSnapshot: { at: number; snap: Snapshot } | null = null
  const rememberSnapshot = (snap: Snapshot) => {
    lastSnapshot = { at: Date.now(), snap }
  }
  const alertSnapshot = () => {
    if (lastSnapshot && Date.now() - lastSnapshot.at < SNAP_FRESH) return lastSnapshot.snap
    const snap = source.snapshot()
    rememberSnapshot(snap)
    return snap
  }
  const revisions = new SnapshotRevisions()
  /** nothing to send it to: no screen and no other machine's link is open, so nothing is built for nobody (an idle
   *  server with the phone closed pays nothing per change and per half minute). The sockets of `live` are the ones
   *  that get it; a screen that opens gets its own at once (websocket.open), and /api/snapshot and the alert handler
   *  build theirs when they need one. A link counts as one: it mirrors this machine (machines.ts keeps its snapshot).
   *  A change advances the revision; the half-minute heartbeat keeps it when the bytes say the same thing. */
  let pendingRefresh = false
  const scheduleSnapshot = (refresh: boolean) => {
    if (snapTimer) {
      // a change that lands while a heartbeat's build waits turns it into a change: its emit said something moved
      if (!refresh) pendingRefresh = false
      return
    }
    if (!live.size) return
    pendingRefresh = refresh
    const wait = Math.min(SNAP_MAX, Math.max(30, snapEnd + snapCost * 4 - Date.now()))
    snapTimer = setTimeout(() => {
      snapTimer = null
      // the last screen left while it waited: this one is for nobody either
      if (!live.size) return
      const began = Date.now()
      const snapshot = timed('snapshot', () => source.snapshot())
      const stamped = pendingRefresh ? revisions.refresh(snapshot) : revisions.changed(snapshot)
      rememberSnapshot(stamped)
      snapEnd = Date.now()
      snapCost = snapEnd - began
      for (const ws of live) send(ws, { type: 'snapshot', snapshot: stamped })
    }, wait)
  }
  source.on('snapshot', () => scheduleSnapshot(false))
  source.on('heartbeat', () => scheduleSnapshot(true))
  source.on('chat', (key) => {
    const watchers = [...live].filter((ws) => ws.data.kind === 'live' && ws.data.chats.includes(key)).map((ws) => ({ ws, link: ws.data.kind === 'live' && !!ws.data.link }))
    if (!watchers.length) return
    const chat = timed('chat', () => source.chat(key))
    if (!chat) return
    // a screen that already holds a base gets only what moved (PERFC-03); a machine's link, which may run an older
    // version, and any chat we cannot diff always get the whole form. The full form carries the same sequence, so a
    // fallback does not leave a screen with a sequence of zero and no guard against a repeated push.
    const update = watchers.some((w) => !w.link) ? source.chatUpdate?.(key, chat) : undefined
    const full = update?.full ?? { type: 'chat', chat }
    for (const { ws, link } of watchers) send(ws, update?.delta && !link ? update.delta : full)
  })
  source.on('terminal', (key, screen) => {
    for (const ws of live) if (ws.data.kind === 'live' && ws.data.term === key) send(ws, { type: 'terminal', chat: key, ...screen })
  })
  // a worker for another machine: its news goes to the main machine's home space, over its main machine's link; while
  // there is none (the main server restarts) the last few wait for it
  const unsent: unknown[] = []
  source.on('news', (news) => {
    const links = [...live].filter((ws) => ws.data.kind === 'live' && ws.data.link)
    for (const ws of links) send(ws, { type: 'news', news } as unknown as ServerEvent)
    if (!links.length && unsent.push(news) > 20) unsent.shift()
  })
  // alerts only go out as push, and not to a device whose app is on screen: it shows nothing for them
  source.on('alert', (alert) => {
    // a worker for another machine: its main machine's link pushes them
    for (const ws of live) if (ws.data.kind === 'live' && ws.data.link) send(ws, { type: 'alert', alert } as unknown as ServerEvent)
    // what its place's Notify lets through: All, Needs me or Off
    const snap = alertSnapshot()
    if (!notifies(snap, alert)) return
    const onScreen = new Set<string>()
    for (const ws of live) if (ws.data.kind === 'live' && ws.data.visible && ws.data.push) onScreen.add(ws.data.push)
    push?.send(alert, onScreen, waiting(snap)).then(() => source.emit('snapshot'))
  })

  const json = (v: unknown, status = 200) => Response.json(v, { status })

  // The listener is already bound; the first snapshot is still reading every chat's log. The cheap start probe
  // (/api/version) needs nothing from it and answers at once; /api/snapshot says "building" for the caller to retry
  // and a screen's first socket waits at most WARM_CAP. A slow first read costs no closed port and no unbounded wait.
  let warmed = !warmup
  const warming = warmup
    ? Promise.resolve()
        .then(warmup)
        .finally(() => {
          warmed = true
        })
    : null
  const settled = () => Promise.race([warming ?? Promise.resolve(), Bun.sleep(WARM_CAP)]).catch(() => undefined)

  const server = Bun.serve<Sock>({
    port,
    hostname: host,
    idleTimeout: 120,
    async fetch(req, srv) {
      // a foreign Host must be refused before any other check: a DNS-rebinding page sends an Origin that matches its
      // own Host, so sameSite() alone cannot tell it from the app (upstream 3.x answers 421 "wrong host" here too).
      const configured = hosts()
      const listening = srv.port ?? port
      if (!hostAllowed(req.headers.get('host') ?? '', listening, configured)) return wrongHost(req, listening, configured)
      const url = new URL(req.url)
      // the app may sit under a path (/shepherdr): everything is addressed relative to the app's own folder
      const at = url.pathname.indexOf('/api/')
      const path = at >= 0 ? url.pathname.slice(at) : url.pathname
      const q = url.searchParams

      // only this app's own pages may act: another website in your browser can't (no cross-site requests)
      if (path.startsWith('/api/') && path !== '/api/font/InterVariable.woff2' && !sameSite(req, path)) return new Response('forbidden', { status: 403 })

      if (path === '/api/ws') return srv.upgrade(req, { data: { kind: 'live', chats: [], term: null, visible: false, push: null } }) ? undefined : new Response('upgrade failed', { status: 400 })
      if (path === '/api/voice') return srv.upgrade(req, { data: { kind: 'voice', chat: q.get('chat') ?? '' } }) ? undefined : new Response('upgrade failed', { status: 400 })
      if (path === '/api/browser') {
        if (!source.browser) return new Response('no browser here', { status: 404 })
        return srv.upgrade(req, { data: { kind: 'browser', task: q.get('task') ?? '' } }) ? undefined : new Response('upgrade failed', { status: 400 })
      }

      try {
        if (path === '/api/chat') {
          const key = q.get('chat') ?? ''
          return json({ chat: timed('GET /api/chat', () => source.chat(key)) ?? null, status: source.chatStatus?.(key) })
        }
        // a worker polls this route to mirror this machine: it needs the revision to tell a heartbeat from a change.
        // While the first snapshot builds, say so instead of making the caller wait on the slow read (it retries).
        if (path === '/api/snapshot') return warmed ? json(timed('GET /api/snapshot', () => revisions.refresh(source.snapshot()))) : json({ building: true }, 503)
        // which Shepherdr answers: a start from another plugin folder or version stops it (scripts/plugin.ts)
        if (path === '/api/version') return json(running())
        // the updater restarts the server only once it has stopped new calls and none is on; both at once, so no call
        // can start in between. It lifts the stop again while it waits for a call to end.
        if (path === '/api/drain' && req.method === 'POST') {
          draining = !!((await req.json()) as { on?: boolean }).on
          return json({ calls: calls.size })
        }
        if (path === '/api/folders') {
          if (!source.folders) return json({ error: 'Adding spaces is not possible here.' }, 404)
          return json(await source.folders(q.get('machine') ?? '', q.get('path') ?? '~'))
        }
        if (path === '/api/spaces' && req.method === 'POST') {
          if (!source.addSpace) return json({ error: 'Adding spaces is not possible here.' }, 404)
          const b = (await req.json()) as AddSpace
          return json(await source.addSpace({ machine: String(b.machine ?? ''), path: String(b.path ?? ''), name: b.name === undefined ? undefined : String(b.name), create: !!b.create }))
        }
        if (path === '/api/worktree') {
          if (!source.worktree) return json({ error: 'Not possible here.' }, 404)
          const what = q.get('what')
          if (what !== 'files' && what !== 'file' && what !== 'diff' && what !== 'patch' && what !== 'pr') return json({ error: 'Ask for files, file, diff, patch or pr.' }, 400)
          const ask = { task: q.get('task') ?? '', what, path: q.get('path') ?? '' } as WorktreeAsk
          return json(await source.worktree(ask))
        }
        if (path === '/api/merge-log') {
          if (!source.gateLog) return json({ error: 'Not possible here.' }, 404)
          const task = q.get('task')?.trim() ?? ''
          const log = q.get('log')?.trim() ?? ''
          if (task && log) return json({ error: 'Ask for a task or a log.' }, 400)
          if (!task && !log) return json({ error: 'Ask for a task or a log.' }, 400)
          if (log && !parseGateLogName(log)) return json({ error: `Not a gate log's name: ${log}` }, 400)
          const from = q.get('from')
          const fromN = from === null || from === '' ? undefined : Number(from)
          if (fromN !== undefined && (!Number.isInteger(fromN) || fromN < 0)) return json({ error: 'The from is a line index.' }, 400)
          const ask: GateLogAsk = log ? { log } : { task }
          if (fromN !== undefined) ask.from = fromN
          return json(await source.gateLog(ask))
        }
        if (path === '/api/activity') {
          if (!source.activity) return json({ error: 'Not possible here.' }, 404)
          const what = q.get('what')
          if (what !== 'turn' && what !== 'output' && what !== 'job') return json({ error: 'Ask for turn, output or job.' }, 400)
          return json(await source.activity({ chat: q.get('chat') ?? '', what, id: q.get('id') ?? '' }))
        }
        if (path === '/api/action' && req.method === 'POST') {
          const a = (await req.json()) as Action
          // the screen sends the per-boot proof it got over its socket as a header (the way a secret's credential
          // travels); a header wins over one in the JSON body. A peer forward has no header and carries the proof the
          // main rewired for this worker, which the source checks against its own token (SEC-04). Other writes ignore it.
          const capability = req.headers.get('x-shepherdr-capability') ?? undefined
          const act = a.type === 'setting' && capability ? { ...a, capability } : a
          // one restart of every coordinator can outlast the idle cut-off (each turn that has to stop, each launch
          // that retries): its answer is the count the row shows, so it gets no cut-off, as the command does
          if (a.type === 'restart-all') srv.timeout(req, 0)
          return json((await source.act(act)) ?? {})
        }
        // an artifact: its page wrapped for a sealed frame, its data alone (pushed into open frames when only that
        // changed), the check's picture of it, and all of it raw for the main machine to pass on
        if (path.startsWith('/api/artifacts/')) {
          const [id, part] = decodeURIComponent(path.slice('/api/artifacts/'.length)).split('/')
          const v = Number(q.get('v')) || undefined
          if (part === 'thumb') {
            const b = await source.artifactThumb(id, q.has('dark'))
            return b
              ? new Response(b, { headers: { 'content-type': b.type || 'image/png', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' } })
              : new Response('no picture', { status: 404 })
          }
          const a = await source.artifact(id, v)
          if (part === 'raw') return a ? json(a) : json({ error: 'No such artifact' }, 404)
          if (part === 'data') return a ? json({ data: a.data ?? null }) : json({ error: 'No such artifact' }, 404)
          if (!a) return new Response('no such artifact', { status: 404 })
          return frameResponse(
            wrapPage(a.html, {
              sent: a.sent,
              data: a.data,
              big: q.has('full'),
              phone: q.get('device') === 'phone',
              theme: q.get('theme') === 'dark' ? 'dark' : q.get('theme') === 'light' ? 'light' : undefined,
            }),
          )
        }
        // the app's font, for artifacts in sealed frames (their origin is opaque, so it is fetched cross-origin)
        if (path === '/api/font/InterVariable.woff2')
          return new Response(Bun.file(FONT), { headers: { 'content-type': 'font/woff2', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400' } })
        if (path === '/api/upload' && req.method === 'POST') {
          // a file over the cap is refused before its body is read into memory, the way dictate refuses a long
          // recording. The signal is passed on so a peer copy stops if the uploader goes away mid-forward.
          if (Number(req.headers.get('content-length') ?? 0) > uploadCap) return json({ error: UPLOAD_TOO_LARGE }, 413)
          const form = await req.formData()
          const file = form.get('file') as File | null
          const chat = String(form.get('chat') ?? '')
          if (!file) return json({ error: 'No file' }, 400)
          // content-length can be left out on a streamed body: the file itself is the last word
          if (file.size > uploadCap) return json({ error: UPLOAD_TOO_LARGE }, 413)
          // Bun's multipart File is a Blob with .stream() but no filesystem path: writing it straight to the inbox as
          // a stream would need a different source.upload signature (and a separate peer path). The cap bounds what
          // is materialized here; arrayBuffer() is a view over one buffer, not a second full copy.
          const p = await source.upload(chat, file.name, new Uint8Array(await file.arrayBuffer()), req.signal)
          return json({ path: p })
        }
        if (path === '/api/file') {
          const at = q.get('path') ?? ''
          const chat = q.get('chat') ?? ''
          // a tile asks for a small copy of a picture, a video's still: made from the chat's own file, never from a path a
          // reply names. A machine with no ffmpeg makes none, and a picture falls back to itself (a still does not: a
          // phone would download the whole video for a tile)
          const want = q.has('thumb') ? ('thumb' as const) : q.has('poster') ? ('poster' as const) : null
          if (want) {
            const small = await source.media?.(chat, at, want)
            // sealed exactly as the file itself is: a small copy is served by whoever made it, and nothing in it runs
            if (small) return sealed(small, small.type || 'application/octet-stream')
            if (want === 'poster') return new Response('no still', { status: 404 })
          }
          const blob = await source.attachment(chat, at)
          return blob ? attachment(blob, basename(at).replace(/^[a-z0-9]+-/, ''), q.has('download'), req.headers.get('range')) : new Response('no such file', { status: 404 })
        }
        // talk to type: the browser's recording, written down here (whisper.cpp); the words go back, never the audio
        if (path === '/api/dictate' && req.method === 'POST') {
          if (!source.dictate) return json({ error: 'This server does not write dictation down.' }, 404)
          // a recording over the cap is refused before it is read into memory
          if (Number(req.headers.get('content-length') ?? 0) > DICTATE_CAP) return json({ error: DICTATE_TOO_LONG }, 413)
          const audio = new Blob([await req.arrayBuffer()], { type: req.headers.get('content-type') ?? '' })
          if (audio.size > DICTATE_CAP) return json({ error: DICTATE_TOO_LONG }, 413)
          // a long recording takes as long as whisper takes: no idle cut-off meanwhile. Its screen going away stops it
          srv.timeout(req, 0)
          try {
            return json({ text: await source.dictate(audio, req.signal) })
          } catch (e) {
            return json({ error: (e as Error).message }, 422)
          }
        }
        if (path === '/api/cli' && req.method === 'POST') {
          const cli = (
            source as Source & {
              cli?(
                a: string[],
                c: { chat?: string; pane?: string; cwd?: string; stdin?: string; local?: boolean; proof?: string; signal?: AbortSignal },
                onStep?: (words: string) => void,
              ): Promise<{ out: string; code: number }>
            }
          ).cli
          if (!cli)
            return json({
              out:
                source.kind === 'demo'
                  ? 'This demo server does not accept shepherdr commands. Target your owning live server or installed helper.\n'
                  : 'This server does not provide the shepherdr command. Check the target URL or installed helper.\n',
              code: 1,
            })
          // the caller's shell says which agent it is (its chat) and which herdr pane it writes from: what tells a
          // message from another agent from the human's own words (live/source.ts toldFrom)
          const b = (await req.json()) as { args: string[]; chat?: string; pane?: string; cwd?: string; stdin?: string }
          // some commands wait long (shepherdr checks waits for GitHub's): no idle cut-off for these
          srv.timeout(req, 0)
          // the caller going away (its command gave up or was interrupted, its connection closed) aborts this: a command that
          // must not outlive its caller reads it (shepherdr line hold, whose reservation would become a hold nobody was told
          // about); every other command goes on to its end, as below
          const gone = new AbortController()
          req.signal.addEventListener('abort', () => gone.abort(), { once: true })
          const ctx = {
            chat: b.chat,
            pane: b.pane,
            cwd: b.cwd,
            stdin: b.stdin,
            local: direct(req),
            proof: req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],
            signal: gone.signal,
          }
          // only a caller that says it can read them gets the interim steps: the new command sends Accept:
          // application/x-ndjson. An older helper (or command) on another machine gets the one application/json
          // object it knows, so the change works across versions in both directions (UXD-08).
          if (!(req.headers.get('accept') ?? '').includes('application/x-ndjson')) return json(await cli.call(source, b.args ?? [], ctx))
          // one {step} line as each step finishes, then the one final {out, code}, as application/x-ndjson. A caller
          // that goes away mid-call (a timeout, Ctrl-C) must never stop the work (but for the commands that read `signal`,
          // which tell it so): guard the enqueue with a flag written by cancel(), so doctor goes on repairing the machines
          // after the client has left.
          const enc = new TextEncoder()
          let closed = false
          const body = new ReadableStream<Uint8Array>({
            async start(controller) {
              const send = (rec: unknown) => {
                if (closed) return
                try {
                  controller.enqueue(enc.encode(`${JSON.stringify(rec)}\n`))
                  // coverage-exempt: only if the stream closes without cancel() first; Bun always calls cancel(), so no test reaches these
                } catch {
                  // coverage-exempt: the same defensive fallback, only reachable without cancel()
                  closed = true
                }
              }
              try {
                const answer = await cli.call(source, b.args ?? [], ctx, (words) => send({ step: words }))
                send(answer)
              } catch (e) {
                send({ out: `${(e as Error).message}\n`, code: 1 })
              } finally {
                if (!closed) {
                  controller.close()
                  closed = true
                }
              }
            },
            cancel() {
              closed = true
              gone.abort()
            },
          })
          return new Response(body, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } })
        }
        if (path === '/api/push/key') return json({ key: push?.publicKey ?? null })
        // what waits on you: the service worker sets the app icon's count with it after a notification button answers
        if (path === '/api/waiting') return json(waiting(source.snapshot()))
        if (path === '/api/push/subscribe' && req.method === 'POST') {
          const b = await req.json()
          push?.subscribe(b.sub, b.device)
          source.emit('snapshot')
          return json({ ok: true })
        }
        // the browser lost its subscription: drop only that endpoint (the same same-origin wall guards this write)
        if (path === '/api/push/subscribe' && req.method === 'DELETE') {
          if (req.headers.get('x-shepherdr') !== '1') return json({ error: 'Not allowed' }, 403)
          const b = await req.json()
          push?.unsubscribe(b.endpoint)
          source.emit('snapshot')
          return json({ ok: true })
        }
        if (path.startsWith('/api/')) return json({ error: 'Not found' }, 404)
      } catch (e) {
        return json({ error: (e as Error).message }, 500)
      }
      return serveStatic(dist, path)
    },
    websocket: {
      open(ws) {
        if (ws.data.kind === 'live') {
          live.add(ws)
          // a screen that opens during the warm-up gets its first snapshot as soon as it is there (within WARM_CAP),
          // then builds one on demand if the first read is still going; a screen that left meanwhile is dropped.
          const first = () => {
            if (!live.has(ws)) return
            send(ws, { type: 'snapshot', snapshot: revisions.refresh(timed('snapshot', () => source.snapshot())) })
          }
          if (warmed) first()
          else void settled().then(first)
          // the screen's own proof of executable-setting writes (SEC-04): over this socket, never in the snapshot or
          // a file. It is a second wall for a caller that can POST but cannot read this socket; one that can do both
          // gets no more from this than it already has (the lead's honest threat model).
          if (source.writeCapability) send(ws, { type: 'capability', capability: source.writeCapability })
          send(ws, { type: 'build', id: build })
          send(ws, { type: 'update', update })
        } else if (ws.data.kind === 'voice' && draining) {
          ws.send(JSON.stringify({ type: 'error', message: 'Shepherdr is updating. Call again in a moment.' }))
          ws.close()
        } else if (ws.data.kind === 'voice' && source.voice) {
          calls.add(ws)
          ws.data.bridge = source.voice(ws.data.chat, { send: (d) => ws.send(d), close: () => ws.close() })
        } else if (ws.data.kind === 'browser' && source.browser) {
          ws.data.bridge = source.browser(ws.data.task, { send: (d) => ws.send(d), close: () => ws.close(), buffered: () => ws.getBufferedAmount() })
        }
      },
      message(ws, msg) {
        const d = ws.data
        if (d.kind === 'live') {
          const m = JSON.parse(String(msg)) as { type: 'ping' } | { type: 'watch'; chats: string[]; term: string | null; visible?: boolean; push?: string | null; link?: boolean }
          if (m.type === 'ping') return void send(ws, { type: 'pong' })
          if (m.type !== 'watch') return
          const before = new Set(d.chats)
          d.chats = m.chats
          d.term = m.term
          d.visible = !!m.visible
          d.push = m.push ?? null
          d.link = !!m.link
          if (d.link) for (const news of unsent.splice(0)) send(ws, { type: 'news', news } as unknown as ServerEvent)
          for (const k of m.chats) {
            if (before.has(k)) continue
            const chat = source.chat(k)
            if (!chat) continue
            // a first watch (or a reconnect, whose watch starts empty) re-establishes the full base and the diff
            // point. Every screen watching this key gets the same full chat, so the next delta means the same thing
            // to all of them (PERFC-03). The subscribing socket gets it whatever it is: a link peer holds no delta
            // base and always gets whole chats, even when the chat has been quiet since it connected.
            const full = source.chatUpdate?.(k, chat)?.full ?? { type: 'chat', chat }
            send(ws, full)
            for (const other of live) if (other !== ws && other.data.kind === 'live' && other.data.chats.includes(k) && !other.data.link) send(other, full)
          }
          rewatch()
        } else if (d.kind === 'voice') {
          if (typeof msg !== 'string') d.bridge?.audio(msg.buffer.slice(msg.byteOffset, msg.byteOffset + msg.byteLength) as ArrayBuffer)
        } else if (d.kind === 'browser') {
          if (typeof msg === 'string') d.bridge?.message(msg)
        }
      },
      close(ws) {
        if (ws.data.kind === 'live') {
          live.delete(ws)
          rewatch()
        } else if (ws.data.kind === 'voice') {
          calls.delete(ws)
          ws.data.bridge?.end()
        } else if (ws.data.kind === 'browser') {
          ws.data.bridge?.end()
        }
      },
    },
  })

  return server
}

function readUpdate(f: string): UpdateStatus | null {
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as UpdateStatus
  } catch {
    return null
  }
}

/** the checkout herdr installed (or linked), its version, and the supervisor that keeps this server (none: started by
 *  hand) */
function running() {
  const root = process.env.SHEPHERDR_ROOT ?? join(import.meta.dir, '..')
  let version = ''
  try {
    version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }).version ?? ''
  } catch {}
  const sup = Number(process.env.SHEPHERDR_SUPERVISOR)
  return { root, version, supervisor: sup > 0 ? sup : null }
}

/** A refused Host gets a small plain-text page naming it and the one command that lets it in. One log line per host. */
function wrongHost(req: Request, port: number, configured: string[]) {
  const host = req.headers.get('host') ?? ''
  const key = host.toLowerCase()
  if (!refusedHosts.has(key)) {
    refusedHosts.add(key)
    // a rebinding page can spin up many names: keep doctor's list and this process's memory bounded
    if (refusedHosts.size > 20) refusedHosts.delete(refusedHosts.values().next().value!)
    console.error(`shepherdr: refused Host ${JSON.stringify(host)} on port ${port}; set app.hosts to allow it`)
  }
  const answer = [
    `wrong host: ${host}`,
    '',
    `This Shepherdr answers to 127.0.0.1:${port}, localhost:${port}, [::1]:${port}${configured.length ? `, ${configured.join(', ')}` : ''}.`,
    '',
    'On this machine, run:',
    '',
    `shepherdr set app.hosts ${host}`,
    ...(configured.length ? ['app.hosts already has names: repeat them in the new value, separated by commas.'] : []),
    '',
  ].join('\n')
  return new Response(answer, {
    status: 421,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
  })
}

/**
 * A browser always names the page a request comes from (Origin) on a POST and a WebSocket; it must be this app's own
 * address. Requests without an Origin come from programs (the shepherdr command, another machine's copy), not from a
 * website. A browser POST must also carry the app's own header, which a cross-site form or no-cors request can't set.
 */
export function sameSite(req: Request, path: string): boolean {
  const origin = req.headers.get('origin')
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? ''
  if (origin !== null) {
    let ok = false
    try {
      const o = new URL(origin)
      ok = o.host === host || o.host === req.headers.get('host')
    } catch {
      ok = false
    }
    if (!ok) return false
  }
  const writes = req.method !== 'GET' && req.method !== 'HEAD'
  if (writes && origin !== null && req.headers.get('x-shepherdr') !== '1') return false
  // fetch metadata: a cross-site request is never let through, Origin or not
  const site = req.headers.get('sec-fetch-site')
  if (
    site === 'cross-site' &&
    (writes ||
      path === '/api/ws' ||
      path === '/api/voice' ||
      path === '/api/browser' ||
      path === '/api/file' ||
      path === '/api/folders' ||
      path === '/api/worktree' ||
      path === '/api/activity' ||
      path === '/api/merge-log' ||
      path === '/api/chat')
  )
    return false
  return true
}

/** Legacy routing hint only. Headers do not authenticate a caller; secret access requires a capability. */
export const direct = (req: Request) => !['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'tailscale-user-login', 'origin'].some((h) => req.headers.has(h))

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
}

function serveStatic(dist: string, path: string) {
  // anything that is not a file is the app (its address carries the place and task)
  const clean = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '')
  const parts = clean.split('/').filter(Boolean)
  // strip a leading mount path such as /shepherdr/
  for (let i = 0; i <= parts.length; i++) {
    const f = join(dist, ...parts.slice(i))
    if (f.startsWith(dist) && existsSync(f) && statSync(f).isFile()) return file(f)
  }
  return file(join(dist, 'index.html'))
}

/** a file served as it is, sealed off: nothing in it runs with this app's origin, and a browser never guesses its type */
function sealed(blob: Blob, type: string) {
  return new Response(blob, {
    headers: {
      'content-type': type,
      'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      'cache-control': 'private, max-age=86400',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  })
}

/** an attached file: a picture, PDF or text opens in the browser (as text, never as a page that runs); the rest
 *  downloads. A video is played part at a time (Range), so a phone starts it before it has all of it and seeks without
 *  downloading it again. Nothing in it runs with this app's origin. */
function attachment(blob: Blob, name: string, download: boolean, range?: string | null) {
  const { type, inline } = fileType(name)
  const head = {
    'content-type': type,
    'content-disposition': `${inline && !download ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    // a PDF needs the browser's own viewer, which a sandbox blocks; it runs nothing of ours either way
    ...(type === 'application/pdf' ? {} : { 'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" }),
    'cache-control': 'private, max-age=86400',
    'cross-origin-resource-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'accept-ranges': 'bytes',
  }
  const s = span(range, blob.size)
  if (s === 'bad') return new Response(null, { status: 416, headers: { ...head, 'content-range': `bytes */${blob.size}` } })
  if (!s) return new Response(blob, { headers: { ...head, 'content-length': String(blob.size) } })
  return new Response(blob.slice(s[0], s[1] + 1), { status: 206, headers: { ...head, 'content-range': `bytes ${s[0]}-${s[1]}/${blob.size}`, 'content-length': String(s[1] - s[0] + 1) } })
}

function file(f: string) {
  const ext = f.slice(f.lastIndexOf('.'))
  const immutable = f.includes('/assets/')
  return new Response(Bun.file(f), {
    headers: {
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      'content-security-policy': APP_CSP,
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  })
}
