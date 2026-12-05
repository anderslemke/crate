// Debug feed: every dlog() line is POSTed to an unlisted ntfy.sh topic so
// Claude can read what the app did on the phone without a screenshot round
// trip (Anders okayed this; see CLAUDE.md "Debug feed from the phone"):
//
//   curl -s "https://ntfy.sh/crate-80313d68b50e/json?poll=1&since=2h" | jq -r .message
//
// The lines are debug state only: which playback route, wake lock status,
// swipes by track title, errors, messages from Tidal's embed. No tokens, no
// account data. Delete this file and its dlog() calls when the debugging is
// done.
const TOPIC = 'crate-80313d68b50e';
const SID = Math.random().toString(36).slice(2, 6); // tells page loads apart
const at = () => new Date().toTimeString().slice(0, 8);

export function dlog(tag, data) {
  const extra =
    data === undefined ? '' : ` ${typeof data === 'string' ? data : JSON.stringify(data)}`;
  const line = `${at()} [${SID}] ${tag}${extra}`.slice(0, 2000);
  try {
    // Plain text body and no custom headers: a "simple" request, no preflight.
    fetch(`https://ntfy.sh/${TOPIC}`, { method: 'POST', body: line, keepalive: true }).catch(
      () => {},
    );
  } catch {
    /* logging must never break the app */
  }
}
