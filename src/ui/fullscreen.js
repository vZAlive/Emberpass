// Full screen with a fallback message for browsers that do not allow it (notably iPhone Safari).
const element = () => document.fullscreenElement || document.webkitFullscreenElement;
export async function toggleFullscreen(toast) {
  const root = document.documentElement;
  try {
    if (element()) { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) throw new Error('unsupported');
    await request.call(root, { navigationUI: 'hide' });
    screen.orientation?.lock?.('landscape').catch(() => {}); // phones only; refusal is fine
  } catch {
    toast('This browser will not go full screen here. On iPhone use Share, then Add to Home Screen.');
  }
}
