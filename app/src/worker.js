// Web Worker for class runs, so the page stays responsive while ~30 booklets are made.
// It receives everything it needs in one message and sends back the finished ZIP.
// No pupil data is stored or logged here.
import { runClass } from './core/classrun.js';

let cancelled = false;

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (msg.type === 'cancel') { cancelled = true; return; }
  if (msg.type !== 'run') return;
  cancelled = false;
  try {
    const res = await runClass(msg.job,
      (done, total, name) => self.postMessage({ type: 'progress', done, total, name }),
      () => cancelled);
    self.postMessage({ type: 'done', ...res }, [res.zip, res.summary].filter(Boolean).map((b) => b.buffer));
  } catch (e) {
    self.postMessage({ type: 'error', error: e.message || String(e) });
  }
};
