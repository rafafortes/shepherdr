# Upgrading and updates

## Upgrading from herdr-projects

Shepherdr 2.0 is the next version of herdr-projects: `herdr plugin update` takes you there.

1. Finish or stop the tasks in flight first: their agents keep running, but nothing follows them any more.
2. `herdr plugin update` needs herdr 0.9.4 or later: run `herdr update` first on an older one.
3. Run `herdr plugin update herdr-projects`, then press your old herdr-projects key (or run the action **Open
   Shepherdr**, or restart herdr). Shepherdr starts and shows its link.

On its first start Shepherdr brings nothing over from herdr-projects: `~/.herdr-projects` stays exactly as it was. It
copies what it is about to change into `~/.herdr-projects-backup-<date>/` (with a README.txt), then stops herdr-projects'
keeper, page server and open board, takes its agent skill out of `~/.claude/skills`, `~/.codex/skills` and
`~/.pi/agent/skills`, takes its sidebar rows out of herdr's `config.toml` (its key stays and opens Shepherdr), and
points a tailnet link its page server took over back where it was. It says so once in the home space's chat.

Later updates are `herdr plugin update` too: the next herdr start, or the next press of the open key, swaps the running
Shepherdr for the new version.

## Going back to herdr-projects

herdr-projects 1.2.27 stays on the branch `legacy-herdr-projects` and the tag `v1.2.27`, with its own README. To go back
with your old tasks and settings as they were:

```sh
herdr plugin action invoke herdr-projects.stop                     # stop Shepherdr
herdr plugin install rafafortes/shepherdr --ref v1.2.27 --yes    # herdr-projects 1.2.27 in its place
cp ~/.herdr-projects-backup-<date>/config.toml ~/.config/herdr/config.toml   # its sidebar rows back
herdr server reload-config
rm ~/.shepherdr/took-over-herdr-projects.json                      # a later upgrade tidies up again
```

If you changed herdr's config since the upgrade, paste the `# >>> herdr-projects sidebar` block from the backup's
`config.toml` back in instead of copying the whole file. Then press the herdr-projects key: the board opens, and its
keeper and agent skill come back by themselves. Shepherdr's own data stays in `~/.shepherdr` for a later try; to
return to Shepherdr, `herdr plugin install rafafortes/shepherdr --yes`.

## Backups

An update can be taken back (below), but a store that a wrong setting, a hasty delete or a bad release wrote over stays
written over. [Backups](backups.md) has the snapshot: what it holds, what it never holds (secrets, chats, attachments),
how it is kept, and how to put one back with Shepherdr stopped.

## Updates

Shepherdr keeps itself up to date. When its own checkout moves to a new commit (a task merged into main), it makes a
release of that commit in `.releases/`: a frozen copy, with `bun install` run only when the lockfile changed, built and
checked there. Once no voice call is on, it stops new calls and restarts on the release. The server always runs from a
release, never from the checkout, so a later merge can't change what runs; a release that stops as it starts is taken
back. Every open screen then reloads itself to the new version: what you were typing and the files you attached come
back, and it waits until you stop typing, finish a voice call or stop talking to type. A screen reloads only when the
screen itself changed. If an update fails, Shepherdr keeps running the last version, says so at the top of every screen
(tap Why for the error) and tries again on the next commit. It follows the checkout herdr links, so a merge on GitHub
arrives once that checkout pulls it; `shepherdr merge` pulls main there itself after merging a pull request. A change to
the updater itself (`scripts/supervise.ts` and what it imports) starts it again on the new code, with the server, once
that release is past its trial and no voice call is on.

By hand: `bun run build && bun server/main.ts` serves on `http://127.0.0.1:7787` (`SHEPHERDR_PORT` to change it).

## Before the release that checks the Host header

That release refuses any request whose `Host` is neither a loopback address nor a name you set. Set
the name your phone uses **before** installing that release, on the machine that runs Shepherdr:

```sh
shepherdr set app.hosts <the host your phone uses>
```

Several names go in one comma-separated value, at Everywhere or for this machine. Nothing is stored in the repository.
A refused request gets a page with the exact command for the host it saw, and the server logs each refused host once;
`shepherdr doctor` and the app's health details name it too. Until the setting is named, only the loopback page and the
`shepherdr` command work — they never depend on it. The lab-ingress proxy passes `Host` through untouched, so the
published page keeps working once its name is set. `x-forwarded-host` is deliberately not trusted here: a browser can
send that header itself.

## The quota switch

Two new settings, both at Everywhere, a machine or a space: `quota.switchAt` (a share, or off) and `quota.switchLast` (use it anyway,
or wait for the refill). **`quota.switchAt` is off by default, so nothing changes when you update**: a backup takes over only
after an error, a cap or a run-out, as before. Set it in Settings → Models → Limits & usage → Quota settings, or with `shepherdr set
quota.switchAt 80%` (`--space NAME` for one space), and a new start leaves a provider whose quota window is at or past that
share. The Quotas switches and the warning share moved into the same closed Quota settings line. How it works, which reading
covers which model, and when a reading is ignored (a failed read, a stale figure after 25 minutes, an API-key login):
[Quota switch](settings.md#quota-switch). Going back to an older release leaves the two keys in `settings.json`, unread.

## Lists of available models

Every chat CLI has a list of the models it offers on a machine (`claude.models`, `codex.models`, `pi.models`,
`opencode.models`, `agy.models`; [Available models](settings.md#available-models)). Each is `all` until you set it, so an
existing setup behaves as before and nothing is written for you: no value is migrated, and the `=0` entries you may
have built in `models.maxAtOnce` to hide models stay as they are (Settings → Models → Available models has **Move blocked
models here…**, which turns them into lists after a preview, and only when you press it).

A setup that already set `opencode.models` changes in three ways. A model its list leaves out is no longer started: a task
whose chain names one goes to the next model with room, or is held as `Blocked: every model it may use is not on the
available models list` until you change the list or its agent; before, such a model was only hidden from the menus and a
task naming it started anyway. An agent already running on it keeps running. A pin or a recent pick of a model the list
leaves out no longer brings it back into a picker (the model a slot already names still shows). And `shepherdr models` names
the models a list leaves out apart from a CLI's own older ones. To go back to the earlier behaviour for a CLI, set its list
to `all`.

A list can also be `none`: the CLI then offers no model on the machine, its own default included, and nothing new
starts on it. Before, None on the Available models tab wrote nothing and a CLI blocked whole could only be written as
caps at 0; **Move blocked models here…** now turns such caps (a CLI's own `codex=0`, or every model at 0) into `none`
after its preview, except for Claude Code while it has extra accounts, which follow its list. A settings file from
before keeps working: an empty text is still every model.

## Chains of ten backups

A role's chain holds a primary and up to ten backups (five before): Backup 6 to 10 have keys of their own
(`task.fallback6`, `task.fallback6Model`, `task.fallback6Effort` and so on, for each role;
[A chain of backups](settings.md#a-chain-of-backups)), off until you add one, so an existing chain reads as it did. A
profile saved while a chain ended at Backup 5 has no word of the later ones: applying it takes out any Backup 6 to 10 set
since, at every level it holds, so it restores the chain it saved. Going back to an older release leaves those keys in
`settings.json`, unread: a chain then ends at its fifth backup.
