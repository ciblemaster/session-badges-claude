/** One session as the Sessions pane lists it. */
export type PaneRow = { id: string; title: string; state: string; isSelf: boolean }

declare module 'claude-code' {
  interface PluginState {
    'session-badges': { rows: Shaped<PaneRow[]> }
  }
}
