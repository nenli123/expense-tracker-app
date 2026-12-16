// Starts the app: which page (view) shows, the passcode, and loading this
// month's numbers from the Sheet.
//
// The pages are in index.html: dashboard-view, log-view and passcode-view.
// Only one shows at a time.

// The categories are remembered in this browser, so Log expense can show
// them even before the Sheet answers (or with no internet).
const CATEGORIES_KEY = 'expenseTracker.categories';

let monthData = null;   // the Sheet's last answer for this month
let loadNumber = 0;     // counts loads, so an older, slower answer can't replace a newer one
let justSent = [];      // expenses that reached the Sheet after monthData was read: { id, expense, sentAt }
let loadAgainTimer = null;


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


// ----- The Dashboard's numbers -----

/**
 * Expenses the Sheet's answer may not include yet: everything still in the
 * outbox, plus ones that reached the Sheet after the answer was read.
 * (The Dashboard skips any whose ID the answer already has.)
 */
function pendingExpenses() {
  const fromOutbox = outboxItems().map(function (item) {
    return Object.assign({ id: item.id }, item.expense);
  });
  const sent = justSent.map(function (s) {
    return Object.assign({ id: s.id }, s.expense);
  });
  // Each expense once, even if it's briefly in both lists.
  const seen = {};
  return fromOutbox.concat(sent).filter(function (e) {
    if (seen[e.id]) return false;
    seen[e.id] = true;
    return true;
  });
}

function drawDashboard() {
  renderDashboard(monthData, pendingExpenses());
}

/**
 * Reads this month from the Sheet, then redraws the Dashboard and refreshes
 * the categories on Log expense.
 */
async function loadMonth() {
  if (!getPasscode()) return;
  const myNumber = ++loadNumber;
  const startedAt = Date.now();
  if (!monthData) setStatus('Loading…');

  try {
    const result = await callBackend('month');
    if (myNumber !== loadNumber) return; // a newer load has started; let it win
    monthData = result;
    // Expenses sent before this read started are in this answer now.
    justSent = justSent.filter(function (s) { return s.sentAt >= startedAt; });
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(result.categories));
    setLogCategories(result.categories);
    setStatus('');
    drawDashboard();
  } catch (err) {
    if (myNumber !== loadNumber) return;
    if (err.badPasscode) {
      localStorage.removeItem(CATEGORIES_KEY);
      showPasscode('Wrong passcode. Try again.');
      return;
    }
    setStatus(monthData
      ? "Couldn't update the numbers: " + err.message
      : err.message, true);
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
  loadAgainTimer = setTimeout(loadMonth, 800);
}


// ----- Start -----

el('passcode-form').addEventListener('submit', function (event) {
  event.preventDefault();
  savePasscode(el('passcode').value);
  showDashboard();
  loadMonth();
  outboxSendNow(); // anything that was waiting for the passcode
});

// + on the Dashboard: open Log expense. Done inside the tap itself, so the
// number keypad can open straight away.
el('dash-plus').addEventListener('click', function () {
  showView('log');
  openLog();
});

// The house icon on Log expense: back to the Dashboard.
logOnClose = showDashboard;

startOutbox({
  onBadPasscode: function () { showPasscode('Wrong passcode. Try again.'); },
  // The outbox changed (an expense saved or sent): redraw with it counted.
  onChange: function () { if (!el('dashboard-view').hidden) drawDashboard(); },
  // An expense reached the Sheet: keep counting it, and read the month again.
  onSent: function (item) {
    justSent.push({ id: item.id, expense: item.expense, sentAt: Date.now() });
    loadMonthSoon();
  }
});

// Coming back to the app: open on the Dashboard, unless you're in the middle
// of typing an expense (then stay on Log expense so you don't lose it).
// A half-typed expense older than 30 minutes is thrown away first.
// Also read the month again: things may have changed in the Sheet, or a new
// month may have started.
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') return;
  dropOldDraft();
  const typing = !el('log-view').hidden && logHasInput();
  if (el('passcode-view').hidden && !typing) showDashboard();
  loadMonth();
});

// Opening the app: the same rule. A half-typed expense (the draft) less than
// 30 minutes old brings you back to Log expense with it filled in;
// otherwise the Dashboard.
setLogCategories(JSON.parse(localStorage.getItem(CATEGORIES_KEY) || '[]'));

if (!getPasscode()) {
  showPasscode();
} else {
  if (restoreDraft()) showView('log');
  else showDashboard();
  loadMonth();
}
