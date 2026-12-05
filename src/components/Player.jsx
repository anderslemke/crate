import React, { useEffect, useRef, useState } from 'react';
import { getPreviewUrl } from '../api/tidal.js';
import { dlog } from '../debug.js';

const fmt = (s) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const EMBED_ORIGIN = 'https://embed.tidal.com';

// Playback is a 30s preview, by one of two routes.
//
// Preferred: our own <audio> tag with the clip url, which gives us a real
// progress bar and a transport we control. Fallback: tell Tidal's embed to
// play, which it does — but only from a press. Firing that command on card
// open is what made this look broken all day; without a gesture behind it
// iOS drops it silently.
//
// So playback only ever starts inside a gesture. The next card's clip and
// embed are both in the DOM already, loaded but unplayed, which is what lets
// a swipe double as the press for the track that's coming: Deck fires
// `crate-play-next` synchronously from the swipe, and the play command for the
// next track runs while that gesture is still live.
export default function Player({ track, next, creds }) {
  const audios = useRef(new Map()); // itemId -> <audio>
  const frames = useRef(new Map()); // itemId -> <iframe>
  const [urls, setUrls] = useState({}); // itemId -> clip url ('' = none)
  const [why, setWhy] = useState('');
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [len, setLen] = useState(30);
  // Debug: the last message the embed posted back to us, verbatim.
  const [fromEmbed, setFromEmbed] = useState('');
  // Set when a swipe already started the next track, so the card switch
  // keeps `playing` on instead of resetting it.
  const startedAhead = useRef(null);

  const send = (itemId, commandName) => {
    frames.current
      .get(itemId)
      ?.contentWindow?.postMessage(JSON.stringify({ commandName }), EMBED_ORIGIN);
  };

  const stop = (itemId) => {
    const el = audios.current.get(itemId);
    if (el && !el.paused) el.pause();
    send(itemId, 'pause');
  };

  // Start `t` from inside a gesture: our clip if we have it, else the embed.
  const start = (t) => {
    const el = audios.current.get(t.itemId);
    if (urls[t.itemId] && el) {
      dlog('start clip', t.title);
      el.play().then(
        () => setPlaying(true),
        (e) => {
          dlog('clip play rejected', String(e?.message || e));
          setWhy(String(e?.message || e));
        },
      );
    } else {
      const frame = frames.current.get(t.itemId);
      dlog('start embed', `${t.title} frame=${frame ? 'present' : 'MISSING'}`);
      send(t.itemId, 'play');
      setPlaying(true);
    }
  };

  // Fetch the clip url for the open card and the one behind it, so both
  // <audio> elements are preloaded before they're needed.
  useEffect(() => {
    let cancelled = false;
    for (const t of [track, next]) {
      if (!t || t.itemId in urls) continue;
      getPreviewUrl(creds, t.trackId).then(
        (url) => !cancelled && setUrls((u) => ({ ...u, [t.itemId]: url })),
        (e) => {
          if (cancelled) return;
          setUrls((u) => ({ ...u, [t.itemId]: '' }));
          if (t === track) {
            dlog('clip missing', String(e?.message || e));
            setWhy(String(e?.message || e));
          }
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [track.itemId, next?.itemId, creds]); // eslint-disable-line react-hooks/exhaustive-deps

  // Card switched: silence everything but the open card, and pick up the
  // playing state from the swipe that may already have started it.
  useEffect(() => {
    setWhy('');
    setPos(0);
    setLen(30);
    for (const id of audios.current.keys()) if (id !== track.itemId) stop(id);
    for (const id of frames.current.keys()) if (id !== track.itemId) stop(id);
    setPlaying(startedAhead.current === track.itemId);
    startedAhead.current = null;
    // Drop urls for cards that are gone.
    setUrls((u) => {
      const keep = {};
      for (const t of [track, next]) if (t && t.itemId in u) keep[t.itemId] = u[t.itemId];
      return keep;
    });
  }, [track.itemId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const toggle = () => {
      if (playing) {
        dlog('toggle -> pause', track.title);
        stop(track.itemId);
        setPlaying(false);
      } else {
        start(track);
      }
    };
    // Fired by Deck from inside the swipe gesture, before the deck advances.
    const playNext = () => {
      if (!next) return;
      dlog('play-next', next.title);
      stop(track.itemId);
      startedAhead.current = next.itemId;
      start(next);
    };
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('crate-toggle-play', toggle);
    window.addEventListener('crate-play-next', playNext);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('crate-toggle-play', toggle);
      window.removeEventListener('crate-play-next', playNext);
    };
  }, [urls, playing, track.itemId, next?.itemId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Debug: whatever the embed says to its parent, if anything.
  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== EMBED_ORIGIN) return;
      const text = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
      dlog('widget', text.slice(0, 500));
      setFromEmbed(`${new Date().toTimeString().slice(0, 8)} ${text}`.slice(0, 300));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const src = urls[track.itemId];
  // Debug readout: which route the open card is on, and why.
  const route = !(track.itemId in urls)
    ? 'clip: fetching…'
    : src
      ? 'route: clip'
      : `route: embed (no clip${why ? ` · ${why}` : ''})`;
  const nextRoute = next
    ? !(next.itemId in urls)
      ? 'next: fetching…'
      : urls[next.itemId]
        ? 'next: clip ready'
        : 'next: embed'
    : 'next: none';

  return (
    <div className="player card">
      <div className="embeds">
        {[track, next].filter(Boolean).map((t) => (
          <iframe
            key={t.itemId}
            ref={(el) => {
              if (el) frames.current.set(t.itemId, el);
              else frames.current.delete(t.itemId);
            }}
            className={`embed${t === track ? '' : ' embed-next'}`}
            title={`Tidal player ${t.title}`}
            src={`https://embed.tidal.com/tracks/${t.trackId}`}
            allow="encrypted-media; autoplay"
          />
        ))}
      </div>
      {[track, next].filter(Boolean).map((t) => (
        <audio
          key={t.itemId}
          ref={(el) => {
            if (el) audios.current.set(t.itemId, el);
            else audios.current.delete(t.itemId);
          }}
          src={urls[t.itemId] || undefined}
          preload="auto"
          playsInline
          onTimeUpdate={(e) => t === track && setPos(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => t === track && setLen(e.currentTarget.duration || 30)}
          onEnded={() => t === track && setPlaying(false)}
        />
      ))}
      {/* Our own progress only means anything on our own clip; on the embed
          route its bar above is the real one. */}
      {src && (
        <div className="progress-bar">
          <div
            className="progress-bar-fill"
            style={{ width: len ? `${(pos / len) * 100}%` : 0 }}
          />
        </div>
      )}
      {/* Hearing the clip is what this screen is for, so it gets the primary
          button. Going to Tidal for the full track is the way out, not the
          main move. */}
      <div className="row">
        <button
          className="play-main"
          onClick={() => window.dispatchEvent(new Event('crate-toggle-play'))}
        >
          {playing ? '⏸ Pause' : '▶ Play 30s'}
        </button>
        <span className="stopwatch">{src ? `${fmt(pos)} / ${fmt(len)}` : ''}</span>
      </div>
      <div className="muted small debug">
        {route} · {playing ? 'playing' : 'paused'} · {nextRoute}
        {src && why ? ` · ${why}` : ''}
        <br />
        widget: {fromEmbed || 'nothing received yet'}
      </div>
      <div className="row player-links">
        <a
          className="applink right"
          href={`https://listen.tidal.com/track/${track.trackId}`}
        >
          Full track in Tidal
        </a>
      </div>
    </div>
  );
}
