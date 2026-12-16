// Each mod runs in its own sandbox. The installer puts this module beside each consumer.
import { watchFolder } from "herdr";

// Herdr's folder watch fails three ways (herdr.d.ts, watchFolder): it rejects while 64 folders already wait, an idle
// watch can be reclaimed and go quiet, and a batch holding the folder itself means "refresh everything". keepWatching
// holds one watch on `folder` for good and calls onChange(paths, cx) for a batch, or onChange(null, cx) to read
// everything again (a failed, root or quiet watch). Call the returned check(cx) from a timer: a watch that heard
// nothing for QUIET_MS is cancelled and armed again.
export const QUIET_MS = 15_000;
const RETRY_MS = 5_000;

// Windows watchers report canonical paths (backslashes, the extended-length prefix); a parent watch names `dir/..`.
/** @param {string} path */
const watchPath = (path) => path.replaceAll("\\", "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "").replace(/\/+$/, "").replace(/\/[^/]+\/\.\.$/, "");
export function keepWatching(cx, folder, onChange) {
  let watch = null;
  let heard = Date.now();
  cx.spawn(async (cx) => {
    for (;;) {
      let changed;
      try { watch = watchFolder(folder); changed = await watch; } catch { changed = null; }
      if (changed === null) { await onChange(null, cx); await cx.sleep(RETRY_MS); continue; }
      // [] is a cancelled watch (check already read everything); touching cx ends this loop in a closed copy.
      if (!changed.length) { await cx.sleep(0); continue; }
      heard = Date.now();
      const paths = changed.map(watchPath);
      await onChange(paths.includes(watchPath(folder)) ? null : paths, cx);
    }
  });
  return (cx) => {
    if (Date.now() - heard < QUIET_MS) return;
    heard = Date.now();
    watch?.cancel?.();
    onChange(null, cx);
  };
}
