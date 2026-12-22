'use strict';
// ~/.pulse/sessions.json: which tracked project each Claude Code session belongs to.
// A session keeps updating its project even after its folder changes (e.g. Claude cd's elsewhere);
// moving into another tracked project re-binds it. Written only when a binding changes.
const fs = require('fs');
const { files } = require('./paths');
const { writeJsonAtomic, withLock } = require('./fsutil');

const WEEK = 7 * 24 * 3600e3;

/** Cheap read for the hook's fast path. Any problem -> empty. */
function read() {
  try {
    const d = JSON.parse(fs.readFileSync(files().sessions, 'utf8'));
    return d && typeof d === 'object' ? d : {};
  } catch { return {}; }
}

function update(fn) {
  const file = files().sessions;
  withLock(file, () => {
    const d = read();
    fn(d);
    const now = Date.now();
    for (const [sid, v] of Object.entries(d)) if (!v || now - (Date.parse(v.at) || 0) > WEEK) delete d[sid];
    writeJsonAtomic(file, d);
  });
}

const bind = (sid, projectId) => update(d => { d[sid] = { project: projectId, at: new Date().toISOString() }; });
const unbind = sid => update(d => { delete d[sid]; });

module.exports = { read, update, bind, unbind };
