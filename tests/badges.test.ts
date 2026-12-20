import { expect, mock, test } from 'claude-code/testing'

import { bare, iconFromName, projectOf } from '../hooks/register'

test('bare takes every mark off the front, and only those', async () => {
  expect(bare('🟡 12m 🦊 Fix login')).toBe('Fix login')
  expect(bare('✅ 🤖 Big-text mode Android build')).toBe('Big-text mode Android build')
  expect(bare('🟡 1h05 👨‍👩‍👧 Family app')).toBe('Family app')
  expect(bare('3d printer setup')).toBe('3d printer setup')
  expect(bare('Plain name')).toBe('Plain name')
  expect(bare('✅ 🤖 4m 🦊 Name')).toBe('Name') // what 0.2.0 and 0.3.0 together could write
})

test('projectOf names the repo, worktrees included, and skips shared folders', async () => {
  expect(projectOf('/Users/alex/Projects/tunebox/.claude/worktrees/radio-screen')).toBe('tunebox')
  expect(projectOf('/Users/alex/Projects/cookbook')).toBe('cookbook')
  expect(projectOf('/Users/alex/Projects')).toBe(undefined)
  expect(projectOf('/Users/alex')).toBe(undefined)
})

test('a name says what the session works on', async () => {
  expect(iconFromName('LG app feature parity with Samsung')).toBe('📺')
  expect(iconFromName('Big-text mode Android build')).toBe('🤖')
  expect(iconFromName('Appstore upload by API (like Google Play)')).toBe('🤖')
  expect(iconFromName('Pentest of the staging server')).toBe('🛡️')
  expect(iconFromName('Card payments for resellers')).toBe('💳')
  expect(iconFromName('Car dashboard for iPhone')).toBe('🚗')
  expect(iconFromName('iPhone radio for CarPlay')).toBe('📻')
  expect(iconFromName('Rate prompt wording')).toBe(undefined)
})

const NOW = Date.parse('2026-12-20T15:00:00Z')

test('the sweeper marks sessions, one icon per project, and leaves typed names alone', async ($, on) => {
  mock.store(on, { 'since:a': NOW - 4 * 60_000 })
  const clock = mock.clock(on, { now: NOW })
  const renamed: Record<string, string> = {}
  const rows = [
    { sessionId: 'a', title: 'Fix login', state: 'working', cwd: '/Users/alex/Projects/tunebox/.claude/worktrees/x', label: '(title set by an agent)' },
    { sessionId: 'b', title: '✅ Radio screen', state: 'needs_input', cwd: '/Users/alex/Projects/tunebox', label: '(auto-generated title)' },
    { sessionId: 'c', title: 'Recipes', state: 'idle', lastActivityAt: '2026-12-20T14:00:00Z', cwd: '/Users/alex/Projects/cookbook', label: '(auto-generated title)' },
    { sessionId: 'e', title: '🍎 Car dashboard for iPhone', state: 'needs_input', cwd: '/Users/alex/Projects', label: '(title set by an agent)' },
    { sessionId: 'd', title: 'MY NAME', state: 'working', cwd: '/Users/alex/Projects/x', label: '"MY NAME", folder' },
  ]
  on('mcp.call', (_, e) => {
    if (e.tool === 'set_session_title') renamed[String(e.args.session_id)] = String(e.args.title)
    const body =
      e.tool === 'get_session'
        ? { sessionId: 'self', title: 'Me', state: 'working', cwd: '/Users/alex/Projects/cookbook', label: '(auto-generated title)' }
        : e.tool === 'list_sessions'
          ? rows
          : {}
    return { value: { content: [{ type: 'text' as const, text: JSON.stringify(body) }], isError: false } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // The first sweep runs unawaited; the next comes 15 s on, whichever finishes it.
  await clock.advance(15_000)

  expect(renamed.a).toBe('🟡 4m 🦊 Fix login')
  expect(renamed.b).toBe('🟠 📻 Radio screen')
  expect(renamed.c).toBe('🍳 Recipes') // idle an hour: the ✅ is cleared
  expect(renamed.self?.startsWith('🟡 🍳')).toBe(true)
  expect(renamed.e).toBe('🟠 🚗 Car dashboard for iPhone') // no project folder: topic beats device
  expect(renamed.d).toBe(undefined)
})
