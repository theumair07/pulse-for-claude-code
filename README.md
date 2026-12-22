# Pulse

You close a project, move to the next one, and a few days later you no longer know where you left it.
Pulse is a small Windows desktop widget that remembers for you. For every Claude Code project it shows
the **goal**, which **steps** are done, and whether Claude is **working**, **waiting for you**, **done** or **idle**.

**[Download Pulse for Windows](../../releases/latest/download/Pulse-Setup.exe)** · [What's new](../../releases/latest)

Developed by **Umair Khan**. Free and open source (MIT).

![Pulse on a Windows 11 desktop, showing three project cards](docs/images/light.png)

| Dark | Compact |
|---|---|
| ![Pulse in dark mode](docs/images/dark.png) | ![Pulse in compact view, one line per project](docs/images/compact.png) |

*Shown with sample projects.*

**Try it without installing:** download [docs/demo/index.html](docs/demo/index.html) and open it in a browser. It is the real widget with sample projects.

- **Live state** from Claude Code hooks, including "needs permission" and background agents still running.
- **Goals with steps**, for example Mockup → Design system → Homepage → Publish → Live. The percentage is ticked steps ÷ all steps, never a guess.
- **Plain-language control:** tell Claude "track this in Pulse" or "the mockup is done".
- **Open a project in one click** in the Claude desktop app, VS Code, Cursor, Windsurf, VSCodium or Zed. Only the ones on your PC are listed.
- **Opt-in:** Pulse never writes to projects you don't track.
- **Local:** Pulse sends no data anywhere. Everything stays in files on your PC.

## Install

You need Windows 10 or 11 (tested on Windows 11), [Node.js 20+](https://nodejs.org) and Claude Code. Git is optional.

1. Download [Pulse-Setup.exe](../../releases/latest/download/Pulse-Setup.exe) and run it.
2. Pulse opens with a "Connect to Claude Code" screen. It lists what will change and can show the exact lines. Press **Connect**; your `settings.json` is backed up first.
3. Open a **new** Claude Code session in a project and say "track this project in Pulse".

![The first screen, Connect to Claude Code, listing the three things Pulse will add](docs/images/connect.png)

If Node.js is missing, Pulse says so and links to the download.

**Windows says "unknown publisher"?** The installer is not code-signed yet. Click **More info**, then **Run anyway**. If you prefer, compare the file with the SHA-256 on the release page, or build it from source.

**Updating:** download the new `Pulse-Setup.exe` and run it. Your projects, goals and connection stay.

What **Connect** adds:

| Where | What |
|---|---|
| `~/.pulse` | the command-line tool, the hook, and your project list and status |
| `~/.claude/settings.json` | 8 hook events and one allow rule, `Bash(node ~/.pulse/pulse.js *)`, so progress updates don't ask for permission |
| `~/.claude/commands`, `~/.claude/skills/pulse` | `/track`, `/goal`, `/progress`, `/untrack` and the `pulse` skill |

The widget itself goes to `%LOCALAPPDATA%\Pulse`; no admin rights needed.

Tracking a project also adds `.progress.json` and a short "Progress tracking" section in `CLAUDE.md` to that project.

## Track a project and give it a goal

Just tell Claude, in any language, inside the project:

- "track this project in Pulse" (or `/track`)
- "goal: Homepage live; steps mockup, design system, homepage, publish, live" (or `/goal website` for the preset)
- "the mockup is done", "add a step Thank-you page after Homepage", "waiting for the client's logo"

Claude also ticks steps and updates "Now / Next" on its own as it works (the rule `/track` adds to
the project's CLAUDE.md). The same commands work by hand:

```
node ~/.pulse/pulse.js track [--setup]          node ~/.pulse/pulse.js step done [name]
node ~/.pulse/pulse.js goal website             node ~/.pulse/pulse.js step add "Name" --after "Step"
node ~/.pulse/pulse.js task "now" --next "x"    node ~/.pulse/pulse.js list
```

Presets live in `~/.pulse/presets.json`; add your own.

## The widget

- Click a card (left or right): a menu with Open in Claude (the desktop app) and your editors, Open folder, Pause / Resume tracking, Stop tracking (with Undo).
- Arrow on a card: the full step list with the date each step was ticked.
- Drag the header to move it, the bottom-right corner to resize. It never goes below the taskbar.
- Pin button: keeps Pulse on top of other windows. Lock button: fixes its position and size.
- Compact button (or the tray): one line per project.
- **Ctrl+Alt+P** brings Pulse to the front; press again to send it back (the window behind gets the focus, so every press toggles). Change the key with `{"shortcut": "Ctrl+Alt+K"}` in `~/.pulse/config.json`. A click on the widget also brings it to the front; a click on another window sends it back to the desktop.
- **Background agents:** when Claude's reply ends while agents, workflows or teammates it started are still running, the card stays **Working** and shows "2 agents running" (hover for what the first one does). It turns **Done** after Claude's next reply with nothing left running. Background shells (dev servers, watchers) don't count, so they never keep a project Working.
- Click a step in the step list to tick or un-tick it. The card menu also has Set a goal / Start the next goal, Clear Now / Next and Clear blockers.
- Tray icon: **left-click opens Pulse** in front of your windows (it returns to the desktop when you click elsewhere); **right-click** for the menu: Show/Hide, Always on top, Lock position, Start with Windows, Toast when waiting / done (both off by default), Appearance (Match Windows /
  Light / Dark), Fit to screen (top right, down to the taskbar), Open Pulse folder, Quit.

## How it works

```
your project/                       Claude Code hooks (every session)
  .progress.json  <- goal + steps       |
  CLAUDE.md rule  <- Claude ticks steps  v
                                     ~/.pulse/pulse.js hook   (exits at once for untracked folders)
                                         |
~/.pulse/projects.json   (the list of tracked projects)
~/.pulse/status/<id>.json  (live state, progress, last edited file, git)
                                         |
                              Pulse widget watches these files
```

## Build from source

You also need Rust (MSVC) and the C++ Build Tools:

```powershell
winget install Rustlang.Rustup
winget install Microsoft.VisualStudio.2022.BuildTools   # then add the "Desktop development with C++" workload
powershell -ExecutionPolicy Bypass -File release.ps1    # builds release\Pulse-Setup.exe
```

| Task | Command |
|---|---|
| Connect to Claude Code without the widget | `powershell -ExecutionPolicy Bypass -File install.ps1 -SkipWidget` |
| Preview the widget in a browser | `cd widget; npm install; npm run dev`, open http://localhost:1420 (`?theme=dark`, `?view=compact`, `?setup=connect`) |
| Rebuild the demo page | `cd widget; npm run build:demo` |
| Run the tests | `node --test "cli/test/*.test.js"` |

## Uninstall

Uninstall Pulse from Windows Settings → Apps. That also takes its hooks, permission rule, commands and skill out of Claude Code. Your project list in `~/.pulse` stays, unless you tick "Delete the application data".

To put back `settings.json` exactly as it was before connecting, use the backup next to it: `~/.claude/settings.json.pulse-backup-<date>`.

Your project folders, `.progress.json` files and CLAUDE.md sections are never touched.

## Troubleshooting

| Problem | Try |
|---|---|
| A project never changes state | `node ~/.pulse/pulse.js list`: is it tracked and not paused? Hooks load when a Claude Code session starts, so open a new session after installing. |
| Errors | `~/.pulse/pulse.log` (rotates at 1 MB). The hook never shows errors to Claude Code. |
| A card says "Unknown" | It was working but no event came for 30 minutes: the session probably crashed or was closed. The next prompt fixes it. |
| The widget disappeared after Win+D | "Show desktop" hides every window, Pulse too. Left-click the tray icon. |
| A newly installed editor or Claude Desktop is not in the menu | Pulse looks for them when it starts: quit it from the tray icon and open it again. |
| `cargo` not found | Restart VS Code or the terminal after installing Rust (PATH changes). |
| "Waiting" stays on after you accept a permission | Claude Code sends no signal when you accept, so the card changes when the approved command finishes. |

## License

[MIT](LICENSE) © 2026 Umair Khan

Pulse is an independent project, not affiliated with or endorsed by Anthropic. Claude, VS Code, Cursor, Windsurf, VSCodium and Zed names and logos belong to their owners. The demo wallpaper photo is from [Unsplash](https://unsplash.com/license).
