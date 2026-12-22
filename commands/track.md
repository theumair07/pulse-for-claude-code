---
description: Track this project in Pulse and set its goal and steps
argument-hint: "[display name]"
allowed-tools: Bash(node ~/.pulse/pulse.js *)
---
Track this project in Pulse, my desktop progress widget.

1. From the project root, run `node ~/.pulse/pulse.js track --setup`. If a name was given (`$ARGUMENTS`), add `--name "$ARGUMENTS"`.
2. Run `node ~/.pulse/pulse.js goal` to see the goal and steps.
3. If there is no goal or no steps yet, ask me in one short question for the goal and its steps. Mention the presets from `node ~/.pulse/pulse.js presets` (for a website: `website`). Then set them with `node ~/.pulse/pulse.js goal "<goal>: <step 1>, <step 2>, ..."` or `node ~/.pulse/pulse.js goal <preset>`.
4. Tick steps that are clearly finished already with `node ~/.pulse/pulse.js step done "<name>"`, and set the current work with `node ~/.pulse/pulse.js task "<now>" --next "<next>"`.
5. Reply in two lines: the goal, %, current step; and that the widget shows it live.
