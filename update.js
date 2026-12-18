// Update check: notices when a newer version of the app is on GitHub and
// reloads itself.
//
// Why it's needed: GitHub Pages tells the phone it may reuse its saved copy
// of index.html for 10 minutes ("Cache-Control: max-age=600"). The ?v= numbers
// on the CSS and JS links only help once the new index.html has arrived.
//
// How it works, each time the app opens or you come back to it:
// 1. Download index.html from GitHub, telling the browser not to use its
//    saved copy.
// 2. Read the version number (the ?v= on style.css) in that copy and compare
//    it with the version that's running.
// 3. If GitHub's is newer, reload at './?v=<new number>&r=<time>'. That
//    address has never been used before, so the phone can't have a saved
//    copy of it and has to fetch the new page.
//
// It never reloads while you're typing an expense (it tries again next time),
// and at most once every 2 minutes, so it can't get stuck reloading. It does
// nothing without internet, or when the app is opened as a file on a laptop.

const UPDATE_RELOAD_KEY = 'expenseTracker.updateReloadAt';
const UPDATE_RELOAD_GAP_MS = 2 * 60 * 1000; // at most one update reload every 2 minutes
let updateChecking = false;

// The version that's running: the ?v= number on this page's style.css link.
function runningVersion() {
  const link = document.querySelector('link[href*="style.css?v="]');
  const match = link && /[?&]v=(\d+)/.exec(link.getAttribute('href'));
  return match ? Number(match[1]) : null;
}

async function checkForUpdate() {
  if (location.protocol === 'file:' || updateChecking) return;
  const running = runningVersion();
  if (running === null) return;

  updateChecking = true;
  let latest = null;
  try {
    // './' is the app's own address on GitHub Pages. The ?check= part and
    // cache: 'no-store' both make sure this isn't the saved copy.
    const response = await fetch('./?check=' + Date.now(), { cache: 'no-store' });
    if (response.ok) {
      const match = /style\.css\?v=(\d+)/.exec(await response.text());
      if (match) latest = Number(match[1]);
    }
  } catch (err) {
    // No internet: try again next time.
  } finally {
    updateChecking = false;
  }

  if (latest === null || latest <= running) return;           // nothing newer
  if (logHasInput()) return;                                   // you're typing: next time
  const lastReload = Number(localStorage.getItem(UPDATE_RELOAD_KEY) || 0);
  if (Date.now() - lastReload < UPDATE_RELOAD_GAP_MS) return;  // reloaded just now: don't loop

  localStorage.setItem(UPDATE_RELOAD_KEY, String(Date.now()));
  location.replace('./?v=' + latest + '&r=' + Date.now());
}

// Show the running version at the bottom of the Dashboard, like "v14".
el('app-version').textContent = runningVersion() === null ? '' : 'v' + runningVersion();

// When the app opens, and whenever you come back to it.
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible') checkForUpdate();
});
checkForUpdate();
