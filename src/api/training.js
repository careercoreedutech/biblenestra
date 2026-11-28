// TRAINING VIDEOS (client round 5): the library and the detail of training videos, and the rewarded-ad credit.
// Server: backend/src/routes/training.js + lib/training.js.
//   useTrainingLibrary()        GET /training/videos → { items, loaded, error, online, reload }. Cards carry no URLs.
//   useTrainingVideo(id)        GET /training/videos/:id → { video, loaded, error, online, reload }. videoUrl and
//                               materialsUrl exist ONLY once the server has unlocked the video for this user.
//   creditTrainingAd(api, id)   one watched rewarded ad. Dev builds count it at once (POST unlock-ad). In production the
//                               server credits it through AdMob SSV (purpose 'training:<id>'), so this polls the detail.
// Only the server decides what is unlocked. The app never stores an unlock.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from './auth';

const libMemo = { data: null };
const videoMemo = {};

/** Generic loader used by both hooks: keeps the last good answer, reloads when the connection changes. */
function useLoader(path, memo, pick) {
  const api = useApi();
  const [data, setData] = useState(memo.data);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(!!memo.data);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const load = useCallback(async () => {
    if (!api.online || !path) { setLoaded(true); return null; }
    try {
      const d = await api.request('GET', path);
      const picked = pick(d);
      memo.data = picked;
      if (alive.current) { setData(picked); setError(null); }
      return picked;
    } catch (e) {
      if (alive.current) setError(e);
      return null;
    } finally {
      if (alive.current) setLoaded(true);
    }
  // api is re-created on render, so depending on it would reload forever (same as useUnlocks / useEarnStatus)
  }, [api.online, path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return { data, error, loaded, reload: load, online: api.online };
}

/** The library: { items: [card] }. */
export function useTrainingLibrary() {
  const r = useLoader('/training/videos', libMemo, (d) => d || { items: [] });
  return { ...r, items: r.data && Array.isArray(r.data.items) ? r.data.items : [] };
}

/** One video's detail, or null data while loading. */
export function useTrainingVideo(id) {
  const memo = videoMemo[id] || (videoMemo[id] = { data: null });
  const r = useLoader(id ? `/training/videos/${encodeURIComponent(id)}` : null, memo, (d) => d);
  return { ...r, video: r.data };
}

/**
 * Counts one watched ad toward a video. Returns the fresh detail when the server reports it. In production the
 * unlock-ad route answers SSV_REQUIRED, so the detail is re-read for a short while until the ad count moves.
 * → { credited, video }
 */
export async function creditTrainingAd(api, id) {
  const path = `/training/videos/${encodeURIComponent(id)}`;
  const before = await api.request('GET', path);
  const was = (before.options && before.options.ad && before.options.ad.adsWatched) || 0;
  try {
    const video = await api.request('POST', `${path}/unlock-ad`, {});
    videoMemo[id] = { data: video };
    return { credited: true, video };
  } catch (e) {
    if (!e || e.code !== 'SSV_REQUIRED') throw e;
  }
  for (let i = 0; i < 8; i += 1) {
    await new Promise((res) => setTimeout(res, 1500));
    const now = await api.request('GET', path);
    const cur = (now.options && now.options.ad && now.options.ad.adsWatched) || 0;
    if (now.unlocked || cur !== was) { videoMemo[id] = { data: now }; return { credited: true, video: now }; }
  }
  return { credited: false, video: before };
}

/** The Paystack start for a fee unlock: POST /training/videos/:id/unlock-fee { email }. Shape: { checkout: { reference, url } }. */
export function startTrainingFee(api, id) {
  return (email) => api.request('POST', `/training/videos/${encodeURIComponent(id)}/unlock-fee`, email ? { email } : {});
}
