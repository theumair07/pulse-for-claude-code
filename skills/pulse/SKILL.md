---
name: pulse
description: Control Pulse, the desktop widget that shows the user's Claude Code projects, their goals and steps. Use whenever the user mentions Pulse or wants to track or untrack a project, set or change a goal, add, remove or tick a step, say what is being worked on now, record a blocker, or see progress. Works in any language, e.g. "track this project", "set the goal", "add a step", "the mockup is done", "show progress", "remove this from Pulse".
---

# Pulse

Pulse shows tracked projects on the user's desktop: live state, the goal, and the steps the user assigns.
Everything goes through one CLI, run **from the project folder**:

```
node ~/.pulse/pulse.js <command>
```

Every command updates the widget at once. The allow rule `Bash(node ~/.pulse/pulse.js *)` means these never need a permission prompt.

## Words

- **Goal**: what "finished" means, e.g. "Homepage live".
- **Steps**: the ordered list the user assigns, e.g. Mockup, Design system, Homepage, Publish, Live. % = ticked steps ÷ all steps.
- "Task" usually means a **step** in that list ("add a task: thank-you page"). What is being done right now is the **current task** (`task`).

## Request → command

| The user says (any language) | Run |
|---|---|
| "track this project" | `track --setup`, then `goal` to check; if there is no goal, ask for it in one short question (offer `goal website`) |
| "add these projects: C:\Projects\A, C:\Projects\B (goal website)" | for each folder: `track "<folder>" --setup`, then `goal website --project "<folder>"` (or the goal given). If only names are given, find the folders and confirm the matches before tracking. If no goal was given, track them all, then ask once for the goals |
| "goal: Homepage live; steps mockup, design system, homepage, publish, live" | `goal "Homepage live: Mockup, Design system, Homepage, Publish, Live"` |
| "use the website goal" / a preset name | `goal website` (list presets: `presets`) |
| "add a step: thank-you page" | `step add "Thank-you page" --after "<the step it belongs after>"` (or `--at N`; default end) |
| "remove that step" | `step remove "<name>"` |
| "the mockup is done" | `step done "Mockup"` (no name = the current step) |
| "I ticked that by mistake" | `step undo "<name>"` |
| "hero section now, footer next" | `task "Hero section" --next "Footer"` |
| "waiting for the client's logo" | `blocker "Waiting for client logo"` · solved: `blocker --clear` |
| "show progress" | `goal` |
| "pause this" / "resume it" | `pause` / `resume` |
| "remove this from Pulse" | `untrack` (project files stay) |
| "rename the goal" | `goal "<new goal>"` (goal only, steps stay) |
| "goal reached, next goal: SEO pages live; steps research, briefs, writing" | `goal --new "SEO pages live: Research, Briefs, Writing"` (the old goal moves to history) |
| "clear Now and Next" | `task --clear` |

## Rules

1. Run commands from the project root. Working on another project than the current folder: add `--project "<folder or id>"` to `goal`, `step`, `task` and `blocker`. For goal and step commands in a folder that is not tracked yet, run `track --setup` first, then do what was asked.
2. Use the user's own wording, short: 1 to 3 words per step.
3. Add, remove or rename steps only when asked. Ticking steps and updating the current task you do on your own, as the CLAUDE.md "Progress tracking" rule says.
4. To reorder or replace the whole list, send it again with `goal "<goal>: a, b, c"`. Ticks are kept for steps whose names stay the same.
5. After the command, reply in one line with what Pulse now shows: goal, %, current step.
6. If `~/.pulse/pulse.js` does not exist, say Pulse is not installed and stop.
