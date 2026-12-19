// Starts the app: which page (view) shows, the passcode, which month the
// Dashboard shows, and loading months from the Sheet.
//
// The pages are in index.html: dashboard-view, log-view and passcode-view.
// Only one shows at a time.

// The categories are remembered in this browser, so Log expense can show
// them even before the Sheet answers (or with no internet).
const CATEGORIES_KEY = 'expenseTracker.categories';
// Coming back after this long resets the Dashboard to the current month.
const BACK_TO_THIS_MONTH_MS = 30 * 60 * 1000; // 30 minutes
// The Sheet's last answer for the current month is kept in this browser, so
// opening the app shows those numbers straight away instead of "Loading…".
// They're updated as soon as the Sheet answers again.
const LAST_ANSWER_KEY = 'expenseTracker.lastAnswer';

let shownMonth = currentMonth(); // the month on the Dashboard, like '2026-12'
const monthCache = {};  // each month's last answer from the Sheet, by month
const loadNumbers = {}; // counts loads per month, so an older, slower answer can't replace a newer one
const loadingNow = {};  // months being read from the Sheet right now
let justSent = [];      // expenses that reached the Sheet recently: { id, expense, sentAt }
let loadAgainTimer = null;
let hiddenAt = 0;       // when you last left the app


// ----- Pages -----

function showView(name) {
  ['dashboard', 'log', 'passcode'].forEach(function (v) {
    el(v + '-view').hidden = v !== name;
  });
}

function showPasscode(errorText) {
  showView('passcode');
  el('passcode-message').textContent = errorText || '';
  el('passcode-message').className = 'message' + (errorText ? ' error' : '');
  el('passcode').value = '';
  el('passcode').focus();
}

function showDashboard() {
  showView('dashboard');
  drawDashboard();
}


// ----- Changing months -----

// Shows another month: straight away if it's been loaded before (then
// refreshed in the background), otherwise "Loading…" until the Sheet answers.
// If that month is already being read (say, loaded early in the background),
// it waits for that answer instead of asking the Sheet a second time.
function goToMonth(month) {
  shownMonth = month;
  setStatus(monthCache[month] ? '' : 'Loading…');
  drawDashboard();
  if (!loadingNow[month]) loadMonth(month);
}

// Once the month on screen has loaded, quietly read the month before and
// the month after too (if they aren't loaded yet), so swiping to them shows
// their numbers straight away. This only starts after the shown month has
// arrived, so it never slows that month down.
function loadNeighbours(month) {
  [shiftMonth(month, -1), shiftMonth(month, 1)].forEach(function (m) {
    if (!monthCache[m] && !loadingNow[m]) loadMonth(m);
  });
}

function nextMonth() { goToMonth(shiftMonth(shownMonth, 1)); }
function previousMonth() { goToMonth(shiftMonth(shownMonth, -1)); }


// ----- The Dashboard's numbers -----

/**
 * Expenses a month's answer from the Sheet may not include yet: everything
 * still in the outbox, plus ones that reached the Sheet after that answer
 * was read. (The Dashboard skips any whose ID the answer already has.)
 */
function pendingExpenses(data) {
  const readAt = data ? data.loadedAt : 0;
  const fromOutbox = outboxItems().map(function (item) {
    return Object.assign({ id: item.id }, item.expense);
  });
  const sent = justSent
    .filter(function (s) { return s.sentAt >= readAt; })
    .map(function (s) { return Object.assign({ id: s.id }, s.expense); });
  // Each expense once, even if it's briefly in both lists.
  const seen = {};
  return fromOutbox.concat(sent).filter(function (e) {
    if (seen[e.id]) return false;
    seen[e.id] = true;
    return true;
  });
}

function drawDashboard() {
  const data = monthCache[shownMonth] || null;
  renderDashboard(shownMonth, data, pendingExpenses(data));
}

/**
 * Reads one month from the Sheet (the shown one if none is given), keeps
 * the answer, and redraws the Dashboard if that month is still showing.
 */
async function loadMonth(month) {
  month = month || shownMonth;
  if (!getPasscode()) return;
  const myNumber = (loadNumbers[month] || 0) + 1;
  loadNumbers[month] = myNumber;
  const startedAt = Date.now();
  loadingNow[month] = true;

  try {
    const result = await callBackend('month', { month: month });
    if (loadNumbers[month] !== myNumber) return; // a newer load of this month has started; let it win
    loadingNow[month] = false;
    // Expenses sent before this read started are in this answer.
    result.loadedAt = startedAt;
    monthCache[month] = result;
    if (month === currentMonth()) localStorage.setItem(LAST_ANSWER_KEY, JSON.stringify(result));
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(result.categories));
    setLogCategories(result.categories);
    if (month === shownMonth) {
      setStatus('');
      drawDashboard();
      loadNeighbours(month);
    }
  } catch (err) {
    if (loadNumbers[month] !== myNumber) return;
    loadingNow[month] = false;
    if (err.badPasscode) {
      localStorage.removeItem(CATEGORIES_KEY);
      localStorage.removeItem(LAST_ANSWER_KEY);
      showPasscode('Wrong passcode. Try again.');
      return;
    }
    if (month === shownMonth) {
      setStatus(monthCache[month]
        ? "Couldn't update the numbers: " + err.message
        : err.message, true);
    }
  }
}

// The line at the bottom of the Dashboard: "Loading…" or a problem.
function setStatus(text, isError) {
  el('dash-status').textContent = text;
  el('dash-status').className = 'message' + (isError ? ' error' : '');
}

// When several expenses reach the Sheet one after another, read the month
// once afterwards instead of once for each.
function loadMonthSoon() {
  clearTimeout(loadAgainTimer);
  loadAgainTimer = setTimeout(function () { loadMonth(shownMonth); }, 800);
}


// ----- Start -----

el('passcode-form').addEventListener('submit', function (event) {
  event.preventDefault();
  savePasscode(el('passcode').value);
  setStatus(monthCache[shownMonth] ? '' : 'Loading…');
  showDashboard();
  loadMonth();
  outboxSendNow(); // anything that was waiting for the passcode
});

// + on the Dashboard: open Log expense (without opening the keyboard).
el('dash-plus').addEventListener('click', function () {
  showView('log');
  openLog();
});

// The month arrows, the Today button, and swiping sideways on the Dashboard.
el('dash-prev').addEventListener('click', previousMonth);
el('dash-next').addEventListener('click', nextMonth);
el('dash-today').addEventListener('click', function () { goToMonth(currentMonth()); });
onSwipe(el('dashboard-view'), nextMonth, previousMonth); // swipe left = next month, like turning a page

// The house icon on Log expense: back to the Dashboard.
logOnClose = showDashboard;

startOutbox({
  onBadPasscode: function () { showPasscode('Wrong passcode. Try again.'); },
  // The outbox changed (an expense saved or sent): redraw with it counted.
  onChange: function () { if (!el('dashboard-view').hidden) drawDashboard(); },
  // An expense reached the Sheet: keep counting it, and read the month again.
  onSent: function (item) {
    const now = Date.now();
    // Forget ones from over an hour ago: every month shown since has read them.
    justSent = justSent.filter(function (s) { return now - s.sentAt < 60 * 60 * 1000; });
    justSent.push({ id: item.id, expense: item.expense, sentAt: now });
    loadMonthSoon();
  }
});

// Coming back to the app: open on the Dashboard, unless you're in the middle
// of typing an expense (then stay on Log expense so you don't lose it).
// A half-typed expense older than 30 minutes is thrown away first, and after
// 30 minutes away the Dashboard goes back to the current month.
// Also read the month again: things may have changed in the Sheet.
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') {
    hiddenAt = Date.now();
    return;
  }
  if (hiddenAt && Date.now() - hiddenAt > BACK_TO_THIS_MONTH_MS) {
    shownMonth = currentMonth();
    setStatus(monthCache[shownMonth] ? '' : 'Loading…');
  }
  dropOldDraft();
  const typing = !el('log-view').hidden && logHasInput();
  if (el('passcode-view').hidden && !typing) showDashboard();
  loadMonth(shownMonth);
});

// Opening the app: the same rule. A half-typed expense (the draft) less than
// 30 minutes old brings you back to Log expense with it filled in;
// otherwise the Dashboard, on the current month.
setLogCategories(JSON.parse(localStorage.getItem(CATEGORIES_KEY) || '[]'));

// The numbers from last time, if they're for this month (on the 1st of a
// new month they aren't, so it says "Loading…" instead).
try {
  const lastAnswer = JSON.parse(localStorage.getItem(LAST_ANSWER_KEY) || 'null');
  if (lastAnswer && lastAnswer.month === currentMonth()) monthCache[lastAnswer.month] = lastAnswer;
} catch (err) {
  localStorage.removeItem(LAST_ANSWER_KEY);
}

if (!getPasscode()) {
  showPasscode();
} else {
  setStatus(monthCache[shownMonth] ? '' : 'Loading…');
  if (restoreDraft()) showView('log');
  else showDashboard();
  loadMonth();
}
