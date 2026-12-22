---
description: Update this project's Pulse progress now
allowed-tools: Bash(node ~/.pulse/pulse.js *)
---
Update this project's Pulse progress now, from the work in this conversation and the project as it stands.

1. Run `node ~/.pulse/pulse.js goal` to see the goal and steps.
2. Tick each step that is really finished: `node ~/.pulse/pulse.js step done "<name>"`. Never tick an unfinished step.
3. Set the current and next work: `node ~/.pulse/pulse.js task "<now>" --next "<next>"`.
4. Record a blocker with `node ~/.pulse/pulse.js blocker "<text>"`, or clear old ones with `node ~/.pulse/pulse.js blocker --clear`.
5. Never add, remove or rename steps. If the steps look wrong, ask me.

Reply in one line: goal, %, current step.
