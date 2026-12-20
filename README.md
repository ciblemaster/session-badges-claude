# session-badges

Makes sessions easy to spot in the Claude desktop app sidebar. Each session's name gets marks in front:

- **Status:** 🟡 working (with time, e.g. `🟡 4m`), 🟠 waiting for you, ✅ finished, 🔴 stopped or failed
- **Icon for what the session works on**, from words in its name: 📺 TV, 🤖 Android, 🍎 iPhone, 💻 Mac, 🚗 car, 📻 radio, 💳 payments, 🛡️ security, … When the name has none of them, the session gets its project's icon (🦊, 🐙, …), picked once per project folder (worktrees count as their repo).

![The Claude desktop sidebar with session-badges: status marks, working time and topic icons (demo sessions)](docs/sidebar.png)

Example: `🟡 12m 📻 Radio screen for CarPlay` while working, `✅ 📻 Radio screen for CarPlay` when done.

## Commands

- `/badge 🎮` sets this session's icon; `/badge none` removes it; `/badge` goes back to automatic
- `/badges` opens a pane listing all sessions, grouped: waiting for you, working, failed, done

## Settings

In the mod's settings (`pluginConfigs` → `session-badges` in settings.json, or the settings menu):

- **Your own icons** (`icons`): words in a session's name or folder, then an icon, split by `;`. Example: `game|unity=🎮; flutter=🦋`. These win over project icons.
- **Clear ✅ after (minutes)** (`clearDoneAfterMinutes`, default 30): a finished session you have already looked at loses its ✅ after this long. Unread ones keep it. `0` keeps it always.
- **Show working time** (`showWorkingTime`, default on).

A project icon fits its folder name when it can (🚗 car/OBD, 📻 radio, 🍳 recipe, 🎮 game, 💳 payments, 🩺 health, …), else the next free one from the list.

Sessions started in a shared folder (your home folder or a direct child such as `~/Projects`) have no project icon, so a name with no topic or device word gets none.

## How it works

It needs the Claude desktop app: it renames sessions through the app's session tools. Every session running the mod marks itself at the start and end of each turn. Every 15 seconds, one session (whichever holds a shared lease) marks all the others from the state the app shows, so the work is done once, not once per session.

Names you typed yourself are never touched (renaming them would ask you to approve each change).

Known quirk: a name that starts with a time-like word after the marks (`🟡 5m timer`) loses that word.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install session-badges --marketplace ciblemaster/session-badges-claude
```

From a shell:

```
claude plugin install session-badges --marketplace ciblemaster/session-badges-claude
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `ciblemaster/session-badges-claude`, then Add plugin.

After updating, run `/reload-plugins` in every open session, so no session runs the old version. Quitting the app is not enough: sessions keep running in the background with the code they loaded.

If you install from a local folder, copy your edits into the install first: `claude plugin marketplace update session-badges`, then `claude plugin update session-badges@session-badges`.

## License

MIT
