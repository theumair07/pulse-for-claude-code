---
description: Set or show this project's Pulse goal and steps
argument-hint: "[goal: step 1, step 2, ... | preset name]"
allowed-tools: Bash(node ~/.pulse/pulse.js *)
---
- If no arguments were given, run `node ~/.pulse/pulse.js goal` and show me its output as it is.
- Otherwise run `node ~/.pulse/pulse.js goal "$ARGUMENTS"` and show me its output.
- Use exactly the goal and steps I wrote. Don't add, drop or rename steps.
- If it says the folder is not tracked, tell me to run /track first.
