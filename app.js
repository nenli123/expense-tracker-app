// Starts the app: which page (view) shows, the passcode, which month the
// pages show, and loading months from the Sheet.
//
// The pages are in index.html: dashboard-view, category-view, list-view,
// log-view and passcode-view. Only one shows at a time.

// The categories are remembered in this browser, so Log expense can show
// them even before the Sheet answers (or with no internet).
const CATEGORIES_KEY = 'expenseTracker.categories';
// Coming back after this long resets the pages to the current month.
const BACK_TO_THIS_MONTH_MS = 30 * 60 * 1000; // 30 minutes
// The Sheet's last answers for this month, last month and next month are
// kept in this browser, so opening the app shows those numbers straight away
// (and swiping to the month before or after is instant too). They're updated
// as soon as the Sheet answers again.
const SAVED_MONTHS_KEY = 'expenseTracker.savedMonths';
const OLD_LAST_ANSWER_KEY = 'expenseTracker.lastAnswer'; // before v16: this month only

let shownMonth = currentMonth(); // the month the pages show, like '2026-12'
// The page under Log expense and the passcode: the Dashboard, a Category
// page for one group, like { name: 'category', group: 'Food' }, or an
// Expense list for one category, like { name: 'list', category: 'Drinks',
// back: <the page it was opened from> }, or the income list, which is the
// same page: { name: 'list', income: true, back: { name: 'dashboard' } }.
let page = { name: 'dashboard' };
const monthCache = {};  // each month's last answer from the Sheet, by month
const loadNumbers = {}; // counts loads per month, so an older, slower answer can't replace a newer one
const loadingNow = {};  // months being read from the Sheet right now
let justSent = [];      // changes that reached the Sheet recently: { change, sentAt }
let loadAgainTimer = null;
let reloadTimer = null; // reads the month again after a connection problem
const RELOAD_AFTER_MS = 30 * 1000;
let hiddenAt = 0;       // when you last left the app


// ----- Pages -----

function showView(name) {
  ['dashboard', 'category', 'list', 'log', 'passcode'].forEach(function (v) {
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

// Shows a page (the Dashboard, a Category page or an Expense list) for the
// shown month. A newly opened page starts at the top; going back to a page
// (goingBack) leaves it scrolled where you left it.
function showPage(newPage, goingBack) {
  page = newPage;
  showView(page.name);
  drawPage();
  if (!goingBack) el(page.name + '-view').querySelector('.page-body').scrollTop = 0;
}

function showDashboard() {
  showPage({ name: 'dashboard' });
}

// Tapping a group on the Dashboard. A group with several categories opens
// its Category page. A group with just one (like Needs) skips that page and
// opens the category's Expense list directly.
function openGroup(group) {
  const data = monthCache[shownMonth];
  if (!data) return;
  const names = monthlyCategoriesIn(data.categories, group);
  if (names.length > 1) showPage({ name: 'category', group: group });
  else if (names.length === 1) openCategory(names[0]);
}

// Opens a category's Expense list, remembering the page it came from (for
// going back one level).
function openCategory(category) {
  showPage({ name: 'list', category: category, back: page });
}

// Tapping the cash flow box on the Dashboard ("At a glance"): the income
// list for the shown month (the current month: the section only shows
// there). It opens on this month, not on the month the box is about, so
// going back finds the Dashboard as you left it; swipe right for last month.
function openIncomeList() {
  showPage({ name: 'list', income: true, back: page });
}

// + on any page: open Log expense (without opening the keyboard). The page
// you were on stays in `page`, so going back returns to it.
function openLogPage() {
  showView('log');
  openLog();
}

// Tapping a row under "Spent" on an Expense list: open it on Edit expense.
// The expense is found by its ID among the rows the list shows (the Sheet's,
// plus ones still on this phone). The list stays in `page`, so going back
// returns to it.
function openEditPage(id) {
  const data = monthCache[shownMonth];
  if (!data) return;
  const expense = expensesForMonth(data, changesOnPhone(data)).find(function (e) { return e.id === id; });
  if (!expense) return;
  showView('log');
  openEdit(expense);
}

// Tapping a row on the income list: open it on Edit income, the same way.
function openEditIncomePage(id) {
  const data = monthCache[shownMonth];
  if (!data) return;
  const income = incomeForMonth(data, changesOnPhone(data)).find(function (i) { return i.id === id; });
  if (!income) return;
  showView('log');
  openEditIncome(income);
}

/**
 * Back one level (the swipe from the left edge):
 * - Log expense or Edit expense -> the page that opened it (anything
 *   half-typed or half-edited is thrown away, the same as with the house icon)
 * - Expense list -> the page that opened it (a Category page, or the
 *   Dashboard for Needs); the income list -> the Dashboard
 * - Category page -> the Dashboard
 */
function goBack() {
  if (!el('log-view').hidden) {
    leaveLog();
    showPage(page, true);
  } else if (page.name === 'list') {
    showPage(page.back || { name: 'dashboard' }, true);
  } else if (page.name === 'category') {
    showPage({ name: 'dashboard' }, true);
  }
}


// ----- Changing months -----

// Shows another month: straight away if it's been loaded before (then
// refreshed in the background), otherwise "Loading…" until the Sheet answers.
// If that month is already being read (say, loaded early in the background),
// it waits for that answer instead of asking the Sheet a second time.
function goToMonth(month) {
  shownMonth = month;
  setStatus(monthCache[month] ? '' : 'Loading…');
  drawPage();
  if (!loadingNow[month]) loadMonth(month);
}

function nextMonth() { goToMonth(shiftMonth(shownMonth, 1)); }
function previousMonth() { goToMonth(shiftMonth(shownMonth, -1)); }

// Once the month on screen has loaded, quietly read the month before and
// the month after too (if they aren't loaded yet), so swiping to them shows
// their numbers straight away. This only starts after the shown month has
// arrived, so it never slows that month down.
function loadNeighbours(month) {
  [shiftMonth(month, -1), shiftMonth(month, 1)].forEach(function (m) {
    if (!monthCache[m] && !loadingNow[m]) loadMonth(m);
  });
}

// The month in every page's header: "December" this year; "March 2027" in
// another year, with the Today button showing.
function drawMonthNames() {
  const otherYear = shownMonth.slice(0, 4) !== currentMonth().slice(0, 4);
  const text = monthName(shownMonth) + (otherYear ? ' ' + shownMonth.slice(0, 4) : '');
  document.querySelectorAll('.month-name').forEach(function (name) { name.textContent = text; });
  document.querySelectorAll('.today-button').forEach(function (button) { button.hidden = !otherYear; });
}


// ----- Months kept on the phone -----

// This month, last month and next month are kept; others aren't.
function isNearThisMonth(month) {
  const now = currentMonth();
  return month === now || month === shiftMonth(now, -1) || month === shiftMonth(now, 1);
}

function readSavedMonths() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_MONTHS_KEY) || '{}') || {};
  } catch (err) {
    return {}; // damaged: start again
  }
}

function saveMonthOnPhone(answer) {
  if (!isNearThisMonth(answer.month)) return;
  const saved = readSavedMonths();
  saved[answer.month] = answer;
  // Forget months that are no longer near (after a new month starts).
  Object.keys(saved).forEach(function (m) {
    if (!isNearThisMonth(m)) delete saved[m];
  });
  try {
    localStorage.setItem(SAVED_MONTHS_KEY, JSON.stringify(saved));
  } catch (err) {
    // The phone's storage for this site is full. The numbers still show;
    // they just won't be there straight away next time.
  }
}


// ----- The numbers on the pages -----

/**
 * Changes a month's answer from the Sheet may not include yet, oldest first
 * (dashboard.js puts them in: see pendingChanges): ones that reached the
 * Sheet after that answer was read, then everything still in the outbox.
 * An edit or delete the Sheet said no to (say, its expense was deleted in
 * the browser) is left out, so the pages show the Sheet's version; it waits
 * in the outbox list, marked "needs attention". A delete still in its 5
 * seconds of Undo counts: the expense disappears at once.
 */
function changesOnPhone(data) {
  const readAt = data ? data.loadedAt : 0;
  const sent = justSent
    .filter(function (s) { return s.sentAt >= readAt; })
    .map(function (s) { return s.change; });
  const waiting = outboxItems()
    .filter(function (item) { return !(item.problem && itemType(item) !== 'add'); })
    .map(outboxChange);
  // Each change once, even if it's briefly in both lists.
  const seen = {};
  return sent.concat(waiting).filter(function (c) {
    if (seen[c.key]) return false;
    seen[c.key] = true;
    return true;
  });
}

// Draws the page that's showing (or that's under Log expense) for the shown month.
function drawPage() {
  drawMonthNames();
  const data = monthCache[shownMonth] || null;
  if (page.name === 'category') renderCategoryPage(page.group, data, changesOnPhone(data));
  else if (page.name === 'list' && page.income) renderIncomeList(data, changesOnPhone(data));
  else if (page.name === 'list') renderExpenseList(page.category, data, changesOnPhone(data));
  else renderDashboard(data, changesOnPhone(data), lastMonthOnPhone(), nextYearOnPhone());
}

// Last month, if it's on the phone, with its phone changes, as { data,
// pending }; or null. The Dashboard's "At a glance" boxes use it.
function lastMonthOnPhone() {
  const data = monthCache[shiftMonth(shownMonth, -1)];
  return data ? { data: data, pending: changesOnPhone(data) } : null;
}

// A month of next year that's on the phone (normally next month, in
// December), with its phone changes, as { data, pending }; or null. The
// Dashboard's "Travel left" box uses it when this year has no travel budget.
function nextYearOnPhone() {
  const nextYear = String(Number(shownMonth.slice(0, 4)) + 1);
  const month = Object.keys(monthCache).sort().find(function (m) { return m.slice(0, 4) === nextYear; });
  return month ? { data: monthCache[month], pending: changesOnPhone(monthCache[month]) } : null;
}

/**
 * Reads one month from the Sheet (the shown one if none is given), keeps
 * the answer, and redraws the page if that month is still showing.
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
    saveMonthOnPhone(result);
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(result.categories));
    setLogCategories(result.categories);
    // The Sheet answered, so the connection is fine again.
    clearTimeout(reloadTimer);
    setConnectionNote(null);
    if (month === shownMonth) {
      setStatus('');
      drawPage();
      loadNeighbours(month);
    } else if (page.name === 'dashboard' &&
               (month === shiftMonth(shownMonth, -1) || month === shiftMonth(shownMonth, 1))) {
      // "At a glance" uses last month, and in December next month (next
      // year's travel budget), so draw it again when they arrive.
      drawPage();
    }
  } catch (err) {
    if (loadNumbers[month] !== myNumber) return;
    loadingNow[month] = false;
    if (err.badPasscode) {
      localStorage.removeItem(CATEGORIES_KEY);
      localStorage.removeItem(SAVED_MONTHS_KEY);
      showPasscode('Wrong passcode. Try again.');
      return;
    }
    if (month !== shownMonth) return;
    if (err.canRetry) {
      // No internet, or the Sheet not answering for a moment: not a real
      // error. A quiet grey line under the header says so (outbox.js), and
      // the month is read again by itself (see reloadWhenBack).
      setStatus('');
      setConnectionNote({
        reason: err.offline ? 'Offline' : 'Sheet not answering',
        detail: monthCache[month] ? 'showing saved numbers' : "this month isn't saved on the phone"
      });
      reloadWhenBack();
    } else {
      // A real error (the Sheet said no): red, at the bottom of the page.
      setStatus(monthCache[month]
        ? "Couldn't update the numbers: " + err.message
        : err.message, true);
    }
  }
}

// Reads the shown month again in 30 seconds. The phone getting its
// internet back does it straight away too (see Start).
function reloadWhenBack() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(function () { loadMonth(shownMonth); }, RELOAD_AFTER_MS);
}

// The line at the bottom of each page: "Loading…" or a problem.
function setStatus(text, isError) {
  document.querySelectorAll('.page-status').forEach(function (line) {
    line.textContent = text;
    line.className = 'message page-status' + (isError ? ' error' : '');
  });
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

// The buttons that every page's header has: ‹ › arrows, Today, +, and the
// house icon (back to the Dashboard).
document.querySelectorAll('.month-prev').forEach(function (b) { b.addEventListener('click', previousMonth); });
document.querySelectorAll('.month-next').forEach(function (b) { b.addEventListener('click', nextMonth); });
document.querySelectorAll('.today-button').forEach(function (b) {
  b.addEventListener('click', function () { goToMonth(currentMonth()); });
});
document.querySelectorAll('.open-log').forEach(function (b) { b.addEventListener('click', openLogPage); });
document.querySelectorAll('.go-home').forEach(function (b) { b.addEventListener('click', showDashboard); });

// Swiping sideways changes the month (swipe left = next month, like turning
// a page). A swipe that starts at the left edge goes back one level instead
// (common.js tells the two apart). The Dashboard has nothing to go back to,
// so there every swipe changes the month. Log expense has no month, so
// there only the edge swipe does something.
onSwipe(el('dashboard-view'), nextMonth, previousMonth, null);
onSwipe(el('category-view'), nextMonth, previousMonth, goBack);
onSwipe(el('list-view'), nextMonth, previousMonth, goBack);

// The Expense list's (and income list's) scrolling list: once it's scrolled,
// a soft fade shows just under its top line (style.css, .exp-list.scrolled),
// so rows scrolling up fade out instead of being cut in half. At the top it
// hides again, so it never fades the first heading.
(function () {
  const list = el('list-view').querySelector('.exp-list');
  list.addEventListener('scroll', function () {
    list.classList.toggle('scrolled', list.scrollTop > 0);
  }, { passive: true });
})();
onSwipe(el('log-view'), null, null, goBack);

// Tapping the cash flow box on the Dashboard (the other boxes, and the
// Travel line, aren't buttons).
el('dash-glance').addEventListener('click', function (event) {
  if (event.target.closest('[data-open="income"]')) openIncomeList();
});

// Tapping a group card on the Dashboard.
el('dash-cards').addEventListener('click', function (event) {
  const card = event.target.closest('[data-group]');
  if (card) openGroup(card.dataset.group);
});

// Tapping a category card, or a "Recent" row, on a Category page.
['cat-cards', 'cat-recent'].forEach(function (id) {
  el(id).addEventListener('click', function (event) {
    const item = event.target.closest('[data-category]');
    if (item) openCategory(item.dataset.category);
  });
});

// Tapping a row under "Spent" on an Expense list, or a row on the income
// list ("Coming up" rows have no data-id, so they do nothing).
el('list-items').addEventListener('click', function (event) {
  const row = event.target.closest('[data-id]');
  if (!row) return;
  if (row.dataset.kind === 'income') openEditIncomePage(row.dataset.id); // a row on the income list
  else openEditPage(row.dataset.id);
});

// The phone got its internet back: read the shown month again, which also
// clears the "Offline" line. (The outbox sends by itself too.)
window.addEventListener('online', function () { loadMonth(shownMonth); });

// The house icon on Log expense: back to the Dashboard.
logOnClose = showDashboard;
// After Save changes on Edit expense: back to the list it was opened from
// (already redrawn with the change counted).
logOnEditDone = function () { showPage(page, true); };

startOutbox({
  onBadPasscode: function () { showPasscode('Wrong passcode. Try again.'); },
  // The outbox changed (an expense or a change saved or sent): redraw with it counted.
  onChange: drawPage,
  // An expense or a change reached the Sheet: keep counting it, and read the month again.
  onSent: function (item) {
    const now = Date.now();
    // Forget ones from over an hour ago: every month shown since has read them.
    justSent = justSent.filter(function (s) { return now - s.sentAt < 60 * 60 * 1000; });
    justSent.push({ change: outboxChange(item), sentAt: now });
    loadMonthSoon();
  }
});

// Coming back to the app (it was still open in the background):
// - Within 30 minutes: stay on the page you were on, and on the same month.
// - After 30 minutes: the Dashboard, on the current month. Except if you're
//   in the middle of typing an expense: then stay on Log expense so you
//   don't lose it. An unsaved edit isn't kept: Edit expense closes.
// Either way, a half-typed expense not changed for 30 minutes is thrown
// away first. Then read the month again: things may have changed in the Sheet.
// (Opening the app after it was fully closed is at the bottom of this file.)
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') {
    hiddenAt = Date.now();
    return;
  }
  const longAway = hiddenAt && Date.now() - hiddenAt > BACK_TO_THIS_MONTH_MS;
  dropOldDraft();
  if (longAway) {
    shownMonth = currentMonth();
    setStatus(monthCache[shownMonth] ? '' : 'Loading…');
    const onLog = !el('log-view').hidden;
    const typing = onLog && !isEditing() && logHasInput();
    if (onLog && !typing) leaveLog(); // closes Edit expense, dropping the edit
    if (el('passcode-view').hidden && !typing) showDashboard();
    else drawPage(); // the page under Log expense, now on the current month
  }
  loadMonth(shownMonth);
});

// Opening the app: the same rule. A half-typed expense (the draft) less than
// 30 minutes old brings you back to Log expense with it filled in;
// otherwise the Dashboard, on the current month.
setLogCategories(JSON.parse(localStorage.getItem(CATEGORIES_KEY) || '[]'));

// The numbers from last time for this month, last month and next month.
// (Months that aren't near any more, say on the 1st of a new month, are
// left out: those say "Loading…" instead.)
localStorage.removeItem(OLD_LAST_ANSWER_KEY);
const savedMonths = readSavedMonths();
Object.keys(savedMonths).forEach(function (m) {
  if (isNearThisMonth(m)) monthCache[m] = savedMonths[m];
});

if (!getPasscode()) {
  showPasscode();
} else {
  setStatus(monthCache[shownMonth] ? '' : 'Loading…');
  if (restoreDraft()) showView('log');
  else showDashboard();
  loadMonth();
}
