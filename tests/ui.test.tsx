import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'session-badges',
  component: 'Pane',
  requestId: 'session-badges',
  props: {
    title: 'Sessions',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('the pane groups sessions by state, on every surface', async ($, on) => {
  on('state.get', () => ({
    value: {
      value: { shape: 'rows-1', value: [
        { id: 'a', title: 'Fix login', state: 'working', isSelf: true },
        { id: 'b', title: 'Radio screen', state: 'needs_input', isSelf: false },
        { id: 'c', title: 'Recipes', state: 'idle', isSelf: false },
      ] },
      version: 1,
    },
  }))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Waiting for you \(1\)/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /Working \(1\)/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /Radio screen/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /Failed/ }))).toBe(undefined)
    await ui.unmount()
  }
})

const run = ($: { command: { run: (input: never) => Promise<{ text?: string }> } }, { args }: { args: string }) =>
  $.command.run({ command: 'badge', args, origin: { kind: 'plugin', name: 'test' }, presentation: { layout: 'main', columns: 80 } } as never)

const answerSessions = (on: On, label: string, renamed: string[]) => {
  let title = '✅ Recipes'
  on('mcp.call', (_, e) => {
    if (e.tool === 'set_session_title') renamed.push((title = String(e.args.title)))
    const body = { sessionId: 's1', title, state: 'idle', cwd: '/Users/alex/Projects/cookbook', label }
    return { value: { content: [{ type: 'text' as const, text: JSON.stringify(body) }], isError: false } }
  })
}

test('/badge sets, removes and resets this session\'s icon', async ($, on) => {
  mock.store(on)
  mock.clock(on, { now: Date.parse('2026-12-20T15:00:00Z') })
  const renamed: string[] = []
  answerSessions(on, '(title set by an agent)', renamed)

  expect((await run($, { args: '🎮' })).text).toBe('Icon set to 🎮.')
  expect(renamed.at(-1)).toBe('✅ 🎮 Recipes')
  await run($, { args: 'none' })
  expect(renamed.at(-1)).toBe('✅ Recipes')
  await run($, { args: '' })
  expect(renamed.at(-1)).toBe('✅ 🍳 Recipes')
  expect((await run($, { args: 'game' })).text).toMatch(/one to three emoji/)
})

test('/badge never renames a name the person typed', async ($, on) => {
  mock.store(on)
  mock.clock(on)
  const renamed: string[] = []
  answerSessions(on, '"Recipes", folder /x', renamed)

  expect((await run($, { args: '🎮' })).text).toMatch(/typed by you/)
  expect(renamed).toEqual([])
})
