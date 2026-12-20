import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PaneRow } from '../types'

// Sidebar session names get marks in front:
//   status:  🟡 working (with minutes)  🟠 waiting for you  ✅ finished  🔴 failed
//   project: set with /badge, else picked from words in the name
// This session marks itself at each turn's start and end. Every 15 s one
// session (whichever holds the shared "sweeper" lease) marks all sessions from
// the state the app shows for them, so the work is done once, not per session.
const SERVER = 'ccd_session_mgmt'
const SWEEP_MS = 15_000
const LEASE_MS = 45_000
const PANE = 'session-badges'

const STATUS = { working: '🟡', waiting: '🟠', done: '✅', failed: '🔴' } as const

// What a session is about, from words in its project folder or name. A new
// project takes its topic's icon when it has one; a session in a shared folder
// (no project) uses it before the device icons below.
export const TOPICS: [RegExp, string][] = [
  [/pentest|security|vuln|\bhack/i, '🛡️'],
  [/\bobd\b|\bcars?\b|vehicle|\bdriv(e|ing)\b|garage/i, '🚗'],
  [/radio|podcast/i, '📻'],
  [/music|\bsongs?\b|\baudio/i, '🎵'],
  [/video|movie|\bfilms?\b|stream/i, '🎬'],
  [/recipe|\bcook|\bfood|kitchen/i, '🍳'],
  [/quran|bible|\bbooks?\b|\breader\b/i, '📖'],
  [/\bgames?\b|godot|unity/i, '🎮'],
  [/\bpay|invoice|billing|stripe/i, '💳'],
  [/crypto|wallet|bitcoin/i, '🪙'],
  [/\bshop|\bstore\b|\bcart\b|commerce/i, '🛒'],
  [/\bchat|message|whatsapp|telegram/i, '💬'],
  [/\bmail|newsletter/i, '✉️'],
  [/photo|camera|\bimages?\b/i, '📷'],
  [/\bmaps?\b|travel|\btrips?\b/i, '🗺️'],
  [/weather/i, '⛅'],
  [/health|\bmedic|doctor|clinic/i, '🩺'],
  [/school|\blearn|course|\bquiz/i, '🎓'],
  [/\bseo\b|marketing|\bads\b/i, '📈'],
]

/** What a session works on, from a topic or device word in its name. */
export const iconFromName = (name: string): string | undefined =>
  [...TOPICS, ...BUILT_IN].find(([words]) => words.test(name))?.[1]

const BUILT_IN: [RegExp, string][] = [
  [/android|fire ?(tv|stick)|mi ?box|google play|tcl/i, '🤖'],
  [/\bios\b|iphone|ipad|carplay|apple tv|tvos/i, '🍎'],
  [/\bmac\b|macos|dmg/i, '💻'],
  [/samsung|tizen|\blg\b|webos|\btv\b/i, '📺'],
  [/panel|admin|\bapi\b|server|landing|deploy|cpanel|site/i, '🌐'],
]

// One emoji (with skin tone, variation selector and ZWJ joins), then spaces.
const EMOJI =
  /^(?:\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*)*)\s*/u
const ELAPSED = /^\d+(?:m|h\d*)\s+/

type Settings = { rules: [RegExp, string][]; clearDoneMs: number; showTime: boolean }

/** `game|unity=🎮; flutter=🦋` → rules; a bad entry is skipped. */
const parseRules = (text: string): [RegExp, string][] =>
  text.split(/[;\n]/).flatMap((part): [RegExp, string][] => {
    const [words = '', icon = '', ...extra] = part.split('=')
    if (extra.length > 0 || words.trim() === '' || icon.trim() === '') return []
    try {
      return [[new RegExp(words.trim(), 'i'), icon.trim()]]
    } catch {
      return []
    }
  })

/** The name with every mark this mod adds taken off the front. */
export const bare = (title: string): string => {
  // Marks, a working time and emoji, in any order (older versions of this mod
  // wrote them in another order); a time counts only once a mark came before it,
  // so a name such as "3d printer" keeps its start.
  let rest = title.trimStart()
  let sawMark = false
  for (;;) {
    const hit = rest.match(EMOJI) ?? (sawMark ? rest.match(ELAPSED) : null)
    if (hit === null || hit[0] === '') return rest
    rest = rest.slice(hit[0].length).trimStart()
    sawMark = true
  }
}

/** True when `text` is one to three emoji and nothing else. */
const isEmojiOnly = (text: string): boolean => {
  let rest = text.trim()
  let count = 0
  for (let hit = rest.match(EMOJI); hit !== null && hit[0] !== ''; hit = rest.match(EMOJI)) {
    rest = rest.slice(hit[0].length)
    count++
  }
  return rest === '' && count >= 1 && count <= 3
}

const elapsed = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return ''
  if (minutes < 60) return `${minutes}m`
  const mm = minutes % 60
  return `${Math.floor(minutes / 60)}h${mm === 0 ? '' : String(mm).padStart(2, '0')}`
}

type Row = {
  sessionId: string
  title?: string
  label?: string
  state?: string
  isArchived?: boolean
  lastActivityAt?: string
  cwd?: string
}

/** The JSON a session tool answered, or undefined when it errored or is not JSON. */
const jsonOf = (result: { isError?: boolean; content?: readonly unknown[] }): unknown => {
  if (result.isError) return undefined
  const text = (result.content ?? [])
    .map(block => (block as { text?: string }).text ?? '')
    .join('')
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const getSelf = async ($: EngineInterface): Promise<Row | undefined> => {
  const row = jsonOf(await $.mcp.call(SERVER, 'get_session', { session_id: 'self' })) as Row | undefined
  return typeof row?.sessionId === 'string' ? row : undefined
}

const listOthers = async ($: EngineInterface): Promise<Row[]> => {
  const rows = jsonOf(await $.mcp.call(SERVER, 'list_sessions', { limit: 40 }))
  return Array.isArray(rows) ? (rows as Row[]).filter(row => typeof row?.sessionId === 'string') : []
}

/** Settles with `work`, or rejects once `ms` have passed, so a stuck call can't hold up the sweep. */
const within = <T,>($: EngineInterface, ms: number, work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    $.clock.sleep(ms).then((): never => {
      throw new Error(`timed out after ${ms} ms`)
    }),
  ])

const rename = ($: EngineInterface, sessionId: string, title: string) =>
  within($, 10_000, $.mcp.call(SERVER, 'set_session_title', { session_id: sessionId, title }))

/** A name the person typed is never renamed: the app would ask them each time. */
const isOurs = (row: Row): boolean =>
  /\((auto-generated title|title set by an agent)\)/.test(row.label ?? '')

// Icons handed out to projects, one each, in this order.
const PALETTE = [
  '🦊', '🐙', '🌵', '🍉', '🚀', '🎯', '🧩', '🎸', '🐝', '🌊', '🍄', '🦄', '🔮', '🎲', '🧪',
  '🐳', '🌻', '🍋', '🦉', '🪐', '🎨', '🐢', '⚡', '🍒', '🦋', '🔥', '🌈', '🐧', '🍩', '🎈',
]

/** The project a session works in: its folder, or the repo a worktree belongs to. */
export const projectOf = (cwd: string | undefined): string | undefined => {
  if (!cwd) return undefined
  const repo = cwd.replace(/\/+$/, '').replace(/\/\.claude\/worktrees\/[^/]+$/, '')
  const parts = repo.split('/').filter(Boolean)
  // Home (/Users/<name>) and its direct children (~/Projects) hold many projects.
  if (parts.length <= 3 && (parts[0] === 'Users' || parts[0] === 'home')) return undefined
  return parts[parts.length - 1]
}

/** This project's icon, handing it the next free one the first time. */
const projectIcon = async ($: EngineInterface, project: string): Promise<string> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const held = await $.store.get('projects', { isVersioned: true })
    const map = (held.value ?? {}) as Record<string, string>
    if (map[project]) return map[project]
    const used = new Set(Object.values(map))
    const topic = TOPICS.find(([words]) => words.test(project))?.[1]
    const icon = (topic !== undefined && !used.has(topic) ? topic : undefined) ??
      PALETTE.find(one => !used.has(one)) ?? PALETTE[Object.keys(map).length % PALETTE.length] ?? '📁'
    const { isSet } = await $.store.set('projects', { ...map, [project]: icon }, { ifVersion: held.version })
    if (isSet) return icon
  }
  return ''
}

const iconKey = (id: string) => `icon:${id}`
const sinceKey = (id: string) => `since:${id}`

/** The title `row` should have, or undefined to leave it as it is. */
const compose = async ($: EngineInterface, row: Row, settings: Settings, now: number) => {
  const title = row.title ?? ''
  const name = bare(title)
  if (row.isArchived || !isOurs(row) || name === '' || row.state === undefined) return undefined

  let status = ''
  if (row.state === 'working') {
    const since = (await $.store.get(sinceKey(row.sessionId))) as number | undefined
    const time = settings.showTime && typeof since === 'number' ? elapsed(now - since) : ''
    status = [STATUS.working, time].filter(Boolean).join(' ')
  } else if (row.state === 'needs_input') status = STATUS.waiting
  else if (row.state === 'failed') status = STATUS.failed
  else if (row.state === 'unread') status = STATUS.done
  else if (row.state === 'idle') {
    const last = Date.parse(row.lastActivityAt ?? '')
    const isStale = settings.clearDoneMs > 0 && !Number.isNaN(last) && now - last > settings.clearDoneMs
    status = isStale ? '' : STATUS.done
  } else return undefined

  // Own icon (/badge) first, then a settings rule, then what the session works
  // on (a topic or device word in its name), and only then its project's icon,
  // so sessions of one project still look different from each other.
  const own = (await $.store.get(iconKey(row.sessionId))) as string | undefined
  const project = projectOf(row.cwd)
  const rule = settings.rules.find(([words]) => words.test(name) || (project !== undefined && words.test(project)))
  const fromName = iconFromName(name)
  const icon =
    own === '-'
      ? ''
      : own ?? rule?.[1] ?? fromName ?? (project !== undefined ? await projectIcon($, project) : '')
  const fallback = ''
  return [status, icon || fallback, name].filter(Boolean).join(' ')
}

/** Renames `row` if its marks are out of date; true when it did. */
const applyTo = async ($: EngineInterface, row: Row, settings: Settings, now: number): Promise<boolean> => {
  const next = await compose($, row, settings, now)
  if (next === undefined || next === row.title) return false
  const result = await rename($, row.sessionId, next)
  if (result.isError) throw new Error(`rename refused: ${JSON.stringify(result.content).slice(0, 160)}`)
  return true
}

/** Takes or renews the shared sweeper lease; true when this session holds it. */
const holdLease = async ($: EngineInterface, me: string, now: number): Promise<boolean> => {
  const held = await $.store.get('sweeper', { isVersioned: true })
  const lease = held.value as { owner?: string; until?: number } | undefined
  if (lease?.owner !== me && (lease?.until ?? 0) > now) return false
  const { isSet } = await $.store.set('sweeper', { owner: me, until: now + LEASE_MS }, { ifVersion: held.version })
  return isSet
}

const paneRows = atom({ plugin: 'session-badges', key: 'rows' } as const, [], { shape: 'rows-1' })
let isPaneOpen = false
let isSweeping = false

/** Marks this session now, as `state` (the app's word for it). */
async function markSelf($: EngineInterface, settings: Settings, state: string) {
  const self = await getSelf($)
  if (self === undefined) return
  const now = await $.clock.now()
  if (state === 'working') await $.store.set(sinceKey(self.sessionId), now)
  else await $.store.delete(sinceKey(self.sessionId))
  await applyTo($, { ...self, state }, settings, now)
}

async function tick($: EngineInterface, settings: Settings) {
  if (isSweeping) return
  isSweeping = true
  try {
    const now = await $.clock.now()
    const self = await getSelf($)
    if (self === undefined) return
    const isLeader = await holdLease($, self.sessionId, now)
    if (!isLeader && !isPaneOpen) return

    const rows = [self, ...(await listOthers($))]
    if (isLeader) {
      const ids = new Set(rows.map(row => row.sessionId))
      let renamed = 0
      const errors: string[] = []
      for (const row of rows) {
        // One session's failure must not stop the others from being marked.
        try {
          const since = await $.store.get(sinceKey(row.sessionId))
          if (row.state === 'working' && since === undefined) await $.store.set(sinceKey(row.sessionId), now)
          if (row.state !== 'working' && row.state !== undefined && since !== undefined)
            await $.store.delete(sinceKey(row.sessionId))
          if (await applyTo($, row, settings, now)) renamed++
        } catch (error) {
          errors.push(`${row.sessionId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      // What the last sweep did, for anyone checking on the mod.
      await $.store.set('lastSweep', { at: now, by: self.sessionId, rows: rows.length, renamed, errors: errors.slice(0, 5) })
      // Forget timers and icons of sessions that are gone from the list.
      for (const key of await $.store.keys()) {
        const id = key.replace(/^(since|icon):/, '')
        if (id !== key && !ids.has(id) && key.startsWith('since:')) await $.store.delete(key)
      }
    }
    if (isPaneOpen) {
      const list: PaneRow[] = rows
        .filter(row => !row.isArchived)
        .map(row => ({
          id: row.sessionId,
          title: bare(row.title ?? '') || row.sessionId,
          state: row.state ?? 'idle',
          isSelf: row.sessionId === self.sessionId,
        }))
      await update($, paneRows, () => list)
    }
  } finally {
    isSweeping = false
  }
}


export const register: Register = (on, options) => {
  const settings: Settings = {
    rules: parseRules(String(options.icons ?? '')),
    clearDoneMs: Math.max(0, Number(options.clearDoneAfterMinutes ?? 30)) * 60_000,
    showTime: options.showWorkingTime !== false,
  }
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'badge',
      description: 'Set this session\'s sidebar icon: /badge 🎮, /badge none, or /badge to go back to auto',
      argumentHint: '[emoji | none]',
    })
    await $.command.register({
      name: 'badges',
      description: 'Open a pane listing all sessions by state',
    })
    $.clock.every(SWEEP_MS, () => void tick($, settings).catch(() => {}))
    void tick($, settings).catch(() => {})
    return next(e)
  })

  on('command.run', { command: 'badge' }, async ($, e) => {
    const arg = e.args.trim()
    const self = await getSelf($)
    if (self === undefined) return { text: 'Could not read this session.' }
    if (arg === '') await $.store.delete(iconKey(self.sessionId))
    else if (arg === 'none') await $.store.set(iconKey(self.sessionId), '-')
    else if (isEmojiOnly(arg)) await $.store.set(iconKey(self.sessionId), arg.replace(/\s+/g, ''))
    else return { text: 'Give one to three emoji, e.g. /badge 🎮, or /badge none.' }
    if (!isOurs(self)) return { text: 'Saved, but this session\'s name was typed by you, so it is left alone.' }
    await applyTo($, self, settings, await $.clock.now()).catch(() => false)
    return { text: arg === '' ? 'Icon back to automatic.' : arg === 'none' ? 'Icon removed.' : `Icon set to ${arg}.` }
  })

  on('command.run', { command: 'badges' }, async $ => {
    isPaneOpen = true
    const opened = await $.ui.open({ id: PANE, title: 'Sessions' })
    void tick($, settings).catch(() => {})
    return { text: opened.isPlaced ? 'Sessions pane opened.' : `Sessions pane is waiting: ${opened.reason}` }
  })

  on('ui.close', { id: PANE }, ($, e, next) => {
    isPaneOpen = false
    return next(e)
  })

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) void markSelf($, settings, 'working').catch(() => {})
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) void markSelf($, settings, e.reason === 'answer' ? 'unread' : 'failed').catch(() => {})
    return next(e)
  })

  const GROUPS: [string, string, string[]][] = [
    [STATUS.waiting, 'Waiting for you', ['needs_input']],
    [STATUS.working, 'Working', ['working']],
    [STATUS.failed, 'Failed', ['failed']],
    [STATUS.done, 'Done', ['unread', 'idle']],
  ]

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    isPaneOpen = true
    const rows = await read($, paneRows)
    if (rows.length === 0) return <Text dimColor>Reading sessions…</Text>
    return (
      <Box flexDirection="column">
        {GROUPS.filter(([, , states]) => rows.some(row => states.includes(row.state))).map(([mark, heading, states]) => {
          const inGroup = rows.filter(row => states.includes(row.state))
          return (
            <Box flexDirection="column">
              <Text bold>{`${mark} ${heading} (${inGroup.length})`}</Text>
              {inGroup.map(row => (
                <Text dimColor={row.state === 'idle'}>{`   ${row.title}${row.isSelf ? '  (this one)' : ''}`}</Text>
              ))}
            </Box>
          )
        })}
      </Box>
    )
  })
}
