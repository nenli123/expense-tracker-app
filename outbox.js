// The outbox: expenses and income saved on this phone that haven't reached
// the Sheet yet, and changes to them (Edit expense) that haven't reached it yet.
//
// How it works:
// 1. Save puts the expense in the outbox (kept in localStorage, so it survives
//    closing the app) and the page says "Saved ✓" straight away.
// 2. The outbox sends it to the Sheet in the background. Only when the Sheet
//    confirms it does the expense leave the outbox.
// 3. If the connection fails, it tries again later: after 5 s, 15 s, 30 s,
//    1 min, then every 2 min, and also whenever you reopen the app or your
//    phone gets internet back.
// 4. Every expense gets its own ID here, before the first send. If a send
//    reaches the Sheet but the reply gets lost, the retry sends the same ID,
//    and the Apps Script sees it's already there and doesn't add a second row.
// 5. If the Sheet says no (for example, a category was renamed), retrying
//    won't help, so that expense is marked "needs attention" and waits for you.
// 6. Changes (Save changes on Edit expense) go through the outbox the same
//    way, so they show at once and work with no internet. Changes to one
//    expense are sent in the order you made them, after its add. Editing an
//    expense that's still waiting changes it right there in the outbox, so it
//    reaches the Sheet once, with the new values (unless it's being sent at
//    that very moment: then the change goes right after it).
// 7. Deleting (the trash icon on Edit expense, or Delete in the outbox list)
//    is a 'delete' item that waits 5 seconds before it's sent, while a bar
//    at the bottom says "Deleted "Lunch" · Undo". Undo takes the item out.
//    It's kept on the phone like everything else, so leaving the app during
//    those 5 seconds still deletes. While it waits, nothing else about that
//    expense is sent. If the expense never reached the Sheet, it's simply
//    dropped from the outbox and the Sheet never hears of it.
//
// A line under the header tells you when something hasn't reached the Sheet:
// only after 10 seconds, or once a send has failed, so a normal save doesn't
// flash a warning. Tapping it opens the list.

const OUTBOX_KEY = 'expenseTracker.outbox';
const SHOW_AFTER_MS = 10000;
const RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000];
const UNDO_MS = 5000; // how long Undo shows, and how long a delete waits

let outboxSending = false;   // true while a send is going, so only one runs at a time
let outboxInFlight = null;   // the ID of the item being sent right now
let outboxRetryTimer = null;
let outboxHoldTimer = null;  // sends a delete when its 5 seconds are up
let outboxOptions = {};

// Each item looks like:
//   { id, kind, type, expenseId, expense, before, notBefore, savedAt, failures, error, problem }
//   kind:     'expense' or 'income' (items from before income had no kind:
//             expenses). Income goes to the Income tab (addIncome,
//             editIncome, deleteIncome); "expense" in the names below then
//             means the income entry, and its values are date, source,
//             description and amount.
//   type:     'add' (a new expense; items from before edits had no type),
//             'edit' (new values for an expense) or 'delete'
//   id:       the item's own ID. For an add, it's also the expense's ID.
//   expenseId: for an edit or delete, the ID of the expense
//   expense:  the expense's values (date, category, description, amount,
//             tag, toPay); for an edit, the new ones; for a delete, the
//             ones it had (for the outbox list)
//   before:   for an edit or delete, the values when you opened it (to count
//             the numbers right until the Sheet has the change)
//   notBefore: for a delete, when its 5 seconds of Undo are up (milliseconds)
//   savedAt:  when you tapped Save (milliseconds)
//   failures: how many sends failed because of the connection
//   error:    the last error message
//   problem:  true if the Sheet said no; not retried by itself

function itemType(item) {
  return item.type || 'add';
}

function itemKind(item) {
  return item.kind === 'income' ? 'income' : 'expense';
}

// The ID of the expense (or income) an item is about.
function expenseIdOf(item) {
  return itemType(item) === 'add' ? item.id : item.expenseId;
}

// What the Apps Script calls each kind of item: 'add', 'editIncome'...
function backendAction(item) {
  const type = itemType(item);
  return itemKind(item) === 'income' ? type + 'Income' : type;
}

/**
 * An item as a change the pages can count (see pendingChanges in
 * dashboard.js): { key, kind, type, id (the expense's ID), expense, before }.
 */
function outboxChange(item) {
  return { key: item.id, kind: itemKind(item), type: itemType(item), id: expenseIdOf(item),
    expense: item.expense, before: item.before };
}

// The name to show for an item: the description, or else the category
// (or the source, for income).
function itemName(values) {
  return values.description || values.category || values.source || '';
}

function outboxItems() {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
  } catch (err) {
    return [];
  }
}

function writeOutbox(items) {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  renderOutbox();
}

function updateOutboxItem(id, changes) {
  writeOutbox(outboxItems().map(function (item) {
    return item.id === id ? Object.assign({}, item, changes) : item;
  }));
}

// A new random ID, like '3b241101-e2bb-4255-8caf-4136c566a962'.
function newId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  // Older browsers: 32 random hex digits.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}


// ----- Adding and sending -----

// Puts an expense (or, with kind 'income', an income entry) in the outbox
// and starts sending it.
function outboxAdd(expense, kind) {
  const items = outboxItems();
  items.push({ id: newId(), kind: kind === 'income' ? 'income' : 'expense', expense: expense,
    savedAt: Date.now(), failures: 0, error: '', problem: false });
  writeOutbox(items);
  // Look again just after 10 seconds: if it still hasn't gone, show the line.
  setTimeout(renderOutbox, SHOW_AFTER_MS + 500);
  outboxSendNow();
}

/**
 * Saves new values for an expense (Save changes on Edit expense) and starts
 * sending them. before: the expense as it was when you opened it.
 * If this expense's latest item is still waiting (not being sent right now),
 * that item gets the new values: a new expense then reaches the Sheet once,
 * already changed. Otherwise a new 'edit' item goes at the end.
 * kind: 'expense' (the default) or 'income'.
 */
function outboxEdit(expenseId, expense, before, kind) {
  const items = outboxItems();
  const last = items.filter(function (i) { return expenseIdOf(i) === expenseId; }).pop();
  if (last && last.id !== outboxInFlight && itemType(last) !== 'delete') {
    // A fresh start: the Sheet may accept the new values even if it said no
    // to the old ones.
    writeOutbox(items.map(function (i) {
      return i.id === last.id ? Object.assign({}, i, { expense: expense, failures: 0, error: '', problem: false }) : i;
    }));
  } else {
    items.push({ id: newId(), kind: kind === 'income' ? 'income' : 'expense', type: 'edit',
      expenseId: expenseId, expense: expense, before: before,
      savedAt: Date.now(), failures: 0, error: '', problem: false });
    writeOutbox(items);
  }
  setTimeout(renderOutbox, SHOW_AFTER_MS + 500);
  outboxSendNow();
}

/**
 * Deletes an expense (the trash icon on Edit expense, or Delete in the
 * outbox list). before: its values, for the bar and the outbox list.
 * The delete waits 5 seconds, with Undo, before anything is sent. It's kept
 * on the phone, so leaving the app in those 5 seconds still deletes.
 * kind: 'expense' (the default) or 'income'.
 */
function outboxDeleteExpense(expenseId, before, kind) {
  const now = Date.now();
  const item = { id: newId(), kind: kind === 'income' ? 'income' : 'expense', type: 'delete',
    expenseId: expenseId, expense: before, before: before,
    notBefore: now + UNDO_MS, savedAt: now, failures: 0, error: '', problem: false };
  const items = outboxItems();
  items.push(item);
  writeOutbox(items);
  showUndo('Deleted "' + itemName(before) + '"', function () {
    // Undo: take the delete out (it can't have been sent: it's still waiting).
    if (outboxInFlight === item.id) return;
    writeOutbox(outboxItems().filter(function (i) { return i.id !== item.id; }));
    outboxSendNow();
  });
  outboxSendNow(); // sends nothing for this expense yet, and sets the 5-second timer
}

// True while this item's expense has a delete still in its 5 seconds of Undo
// (the delete itself, or anything before it): it isn't sent yet.
function isHeld(item, items, now) {
  return items.some(function (d) {
    return itemType(d) === 'delete' && d.expenseId === expenseIdOf(item) && d.notBefore > now;
  });
}

/**
 * For each delete whose 5 seconds are up: anything still waiting for that
 * expense before it (an edit, or the add itself) won't be needed. Edits are
 * dropped. If the add is there, the expense never reached the Sheet, so the
 * add and the delete are dropped too: there's nothing to send. Something
 * being sent right now is left alone: the delete then goes after it.
 */
function settleDeletes() {
  const now = Date.now();
  let items = outboxItems();
  let changed = false;
  items.filter(function (d) { return itemType(d) === 'delete' && d.notBefore <= now; }).forEach(function (del) {
    const before = items.filter(function (i) {
      return i.id !== del.id && expenseIdOf(i) === del.expenseId && i.id !== outboxInFlight;
    });
    if (before.length === 0) return;
    const neverSent = before.some(function (i) { return itemType(i) === 'add'; });
    items = items.filter(function (i) {
      return before.indexOf(i) === -1 && !(neverSent && i.id === del.id);
    });
    changed = true;
  });
  if (changed) writeOutbox(items);
}

// Sets a timer for the next delete whose 5 seconds aren't up yet.
function scheduleHeldDeletes() {
  const now = Date.now();
  const times = outboxItems()
    .filter(function (i) { return itemType(i) === 'delete' && i.notBefore > now; })
    .map(function (i) { return i.notBefore; });
  clearTimeout(outboxHoldTimer);
  if (times.length > 0) outboxHoldTimer = setTimeout(outboxSendNow, Math.min.apply(null, times) - now + 50);
}

// Sends everything waiting, oldest first, one at a time.
async function outboxSendNow() {
  if (outboxSending || !getPasscode()) return;
  outboxSending = true;
  clearTimeout(outboxRetryTimer);
  let connectionTrouble = false;

  try {
    // Each time round, read the outbox again and take the oldest item not
    // tried yet in this run. That way an expense saved while another is
    // sending goes next, and one you deleted is skipped. An item waits while
    // an earlier one for the same expense is still in the outbox (say, an
    // edit whose add the Sheet said no to), so changes arrive in order, and
    // while its expense has a delete still in its 5 seconds of Undo.
    const tried = {};
    for (;;) {
      settleDeletes();
      const items = outboxItems();
      const now = Date.now();
      const item = items.find(function (i, n) {
        if (i.problem || tried[i.id] || isHeld(i, items, now)) return false;
        return !items.slice(0, n).some(function (e) { return expenseIdOf(e) === expenseIdOf(i); });
      });
      if (!item) break;
      tried[item.id] = true;
      outboxInFlight = item.id;

      try {
        // The action fits the kind: 'add' / 'edit' / 'delete' for expenses,
        // 'addIncome' / 'editIncome' / 'deleteIncome' for income.
        const action = backendAction(item);
        if (itemType(item) === 'delete') {
          // "Already gone" counts as done: the row isn't there either way.
          await callBackend(action, { id: item.expenseId });
        } else if (itemType(item) === 'edit') {
          await callBackend(action, Object.assign({}, item.expense, { id: item.expenseId }));
        } else {
          await callBackend(action, Object.assign({}, item.expense, { id: item.id }));
        }
        // The Sheet has it (or already had it). Tell the app first (so the
        // Dashboard keeps counting it until it reloads), then let it leave
        // the outbox.
        if (outboxOptions.onSent) outboxOptions.onSent(item);
        writeOutbox(outboxItems().filter(function (i) { return i.id !== item.id; }));
      } catch (err) {
        if (err.badPasscode) {
          updateOutboxItem(item.id, { failures: item.failures + 1, error: 'Wrong passcode.' });
          if (outboxOptions.onBadPasscode) outboxOptions.onBadPasscode();
          return; // nothing can be sent until the passcode is typed again
        }
        if (err.canRetry) {
          updateOutboxItem(item.id, { failures: item.failures + 1, error: err.message });
          connectionTrouble = true;
          break; // the others would fail the same way; try again later
        }
        // The Sheet said no. For an edit whose expense isn't in the Sheet
        // anymore, the message says so and that nothing was changed.
        updateOutboxItem(item.id, { problem: true, error: err.message });
      } finally {
        outboxInFlight = null;
      }
    }
  } finally {
    outboxSending = false;
    outboxInFlight = null;
    scheduleHeldDeletes();
  }

  if (connectionTrouble) scheduleRetry();
}

// Tries again later, waiting longer after each failure.
function scheduleRetry() {
  const waiting = outboxItems().filter(function (i) { return !i.problem; });
  if (waiting.length === 0) return;
  const failures = Math.max.apply(null, waiting.map(function (i) { return i.failures; }));
  const delay = RETRY_DELAYS_MS[Math.min(Math.max(failures - 1, 0), RETRY_DELAYS_MS.length - 1)];
  clearTimeout(outboxRetryTimer);
  outboxRetryTimer = setTimeout(outboxSendNow, delay);
}

// "Try again now" in the list: also retries the ones the Sheet said no to.
function outboxRetryAll() {
  writeOutbox(outboxItems().map(function (item) {
    return Object.assign({}, item, { problem: false });
  }));
  outboxSendNow();
}

// The buttons in the outbox list. No pop-ups: each one can be undone.
// - Delete (a new expense): deletes it, the same way as the trash icon.
// - Discard (a change): takes the change out; Undo puts it back.
// - Keep (a delete): takes the delete out, so the expense stays.
// Something being sent at this very moment can't be stopped, so its button
// does nothing (it leaves the list a moment later).
function outboxListButton(item) {
  if (item.id === outboxInFlight) return;
  const type = itemType(item);
  if (type === 'add') {
    outboxDeleteExpense(item.id, item.expense, itemKind(item));
    return;
  }
  const items = outboxItems();
  const index = items.findIndex(function (i) { return i.id === item.id; });
  if (index === -1) return;
  writeOutbox(items.filter(function (i) { return i.id !== item.id; }));
  if (type === 'edit') {
    showUndo('Change discarded', function () {
      const now = outboxItems();
      now.splice(Math.min(index, now.length), 0, item);
      writeOutbox(now);
      outboxSendNow();
    });
  }
}

// "1 expense" when every item is a new expense; otherwise "2 changes" (an
// edit, a delete, or anything about income).
function itemsText(list) {
  const word = list.every(function (i) { return itemType(i) === 'add' && itemKind(i) === 'expense'; })
    ? 'expense' : 'change';
  return list.length + ' ' + word + (list.length === 1 ? '' : 's');
}

/**
 * The items the line and the list show. While a delete is in its 5 seconds
 * of Undo, it isn't shown (the Undo bar is). Anything else about an expense
 * that's being deleted isn't shown either: it's on its way out.
 */
function shownItems(items) {
  const now = Date.now();
  const deleting = {};
  items.forEach(function (i) { if (itemType(i) === 'delete') deleting[i.expenseId] = true; });
  return items.filter(function (i) {
    return itemType(i) === 'delete' ? i.notBefore <= now : !deleting[expenseIdOf(i)];
  });
}


// ----- The Undo bar -----

const UNDO_GAP = 12;      // the bar floats this far above the Total spent line
const UNDO_FADE_MS = 200; // its fade-out (style.css: .undo-bar.leaving)
let undoAction = null;
let undoTimer = null;
let undoHideTimer = null;
let undoBottom = null;    // where the bar goes, measured from the Total spent line

/**
 * Shows the bar ("Deleted "Lunch" · Undo") for 5 seconds; it slides up and
 * fades in (style.css). Tapping Undo runs onUndo. A new bar replaces an old
 * one (the old one's action then just goes ahead).
 */
function showUndo(text, onUndo) {
  const bar = el('undo-bar');
  el('undo-text').textContent = text;
  placeUndoBar();
  clearTimeout(undoHideTimer);
  bar.classList.remove('leaving');
  bar.hidden = false;
  undoAction = onUndo;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, UNDO_MS);
}

/**
 * Puts the bar 12 pt above the Total spent line. That line is at the same
 * height on every Expense list, so it's measured there, and the same height
 * is used on every other page: the bar is always in the same place. Until
 * it's been measured, style.css's bottom (the same spot, worked out) is used.
 */
function placeUndoBar() {
  const total = el('list-total');
  if (!el('list-view').hidden && !total.hidden) {
    undoBottom = Math.round(window.innerHeight - total.getBoundingClientRect().top + UNDO_GAP);
  }
  if (undoBottom !== null) el('undo-bar').style.bottom = undoBottom + 'px';
}

// Fades the bar out, then hides it. Undo can't be tapped while it fades.
function hideUndo() {
  undoAction = null;
  const bar = el('undo-bar');
  if (bar.hidden) return;
  bar.classList.add('leaving');
  clearTimeout(undoHideTimer);
  undoHideTimer = setTimeout(function () {
    bar.hidden = true;
    bar.classList.remove('leaving');
  }, UNDO_FADE_MS);
}

function undoNow() {
  const action = undoAction;
  clearTimeout(undoTimer);
  hideUndo();
  if (action) action();
}


// ----- The line under the header, and the list -----

// Set by app.js when the month couldn't be read because of the connection:
// { reason: 'Offline' or 'Sheet not answering', detail: 'showing saved
// numbers' }, or null when the Sheet answers again.
let connectionNote = null;

function setConnectionNote(note) {
  connectionNote = note;
  renderOutbox();
}

/**
 * One line under each page's header, for what hasn't reached the Sheet and
 * for the connection:
 * - only the connection: quiet and grey, "Offline · showing saved numbers"
 *   (not tappable; not on Log expense, which shows no numbers)
 * - only the outbox: amber "2 expenses not in the Sheet yet ›", or red if
 *   the Sheet said no to one (tapping opens the list)
 * - both: one line, "Offline · 2 expenses not in the Sheet yet ›"
 */
function renderOutbox() {
  const items = shownItems(outboxItems());
  const now = Date.now();
  const problemItems = items.filter(function (i) { return i.problem; });
  const problems = problemItems.length;
  const late = items.filter(function (i) {
    return !i.problem && (i.failures > 0 || now - i.savedAt > SHOW_AFTER_MS);
  }).length;

  let outboxText = '';
  if (problems > 0) {
    // Mention the waiting ones too, so they aren't hidden behind the problem.
    const waiting = items.length - problems;
    outboxText = itemsText(problemItems) + (problems === 1 ? ' needs' : ' need') + ' attention' +
      (waiting > 0 ? ', ' + waiting + ' waiting' : '');
  } else if (late > 0) {
    outboxText = itemsText(items) + ' not in the Sheet yet';
  }

  // Every page has its own copy of the line, under its header.
  document.querySelectorAll('.outbox-line').forEach(function (line) {
    if (outboxText) {
      line.textContent = (connectionNote ? connectionNote.reason + ' · ' : '') + outboxText + ' ›';
      line.className = 'outbox-line' + (problems > 0 ? ' problem' : '');
      line.disabled = false;
      line.hidden = false;
    } else if (connectionNote) {
      line.textContent = connectionNote.reason + ' · ' + connectionNote.detail;
      line.className = 'outbox-line quiet';
      line.disabled = true; // nothing to open
      line.hidden = false;
    } else {
      line.hidden = true;
    }
  });

  if (!el('outbox-panel').hidden) renderOutboxList(items);
  if (outboxOptions.onChange) outboxOptions.onChange();
}

function renderOutboxList(allItems) {
  const items = shownItems(allItems);
  const list = el('outbox-list');
  list.innerHTML = '';
  if (items.length === 0) {
    list.innerHTML = '<p class="panel-note">Everything is in the Sheet.</p>';
    el('outbox-retry').hidden = true;
    return;
  }
  el('outbox-retry').hidden = false;

  items.forEach(function (item) {
    const e = item.expense;
    const type = itemType(item);
    const row = document.createElement('div');
    row.className = 'exp' + (e.amount < 0 ? ' refund' : '');

    const left = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'exp-name';
    name.textContent = itemName(e);
    const date = document.createElement('div');
    date.className = 'exp-date';
    // A change or a delete says so, and so does income:
    // "Change · Today, Dec 19 · Groceries", "Income · Today, Dec 20 · Paycheck".
    const label = { add: '', edit: 'Change · ', 'delete': 'Delete · ' }[type] +
      (itemKind(item) === 'income' ? 'Income · ' : '');
    date.textContent = label + dateLabel(e.date) + ' · ' + (e.category || e.source);
    const status = document.createElement('div');
    status.className = 'outbox-status' + (item.problem ? ' problem' : '');
    if (item.problem) status.textContent = 'The Sheet said: ' + item.error;
    else if (item.failures > 0) status.textContent = 'Not sent yet: ' + item.error;
    else status.textContent = 'Waiting to send';
    left.append(name, date, status);

    const right = document.createElement('div');
    right.className = 'outbox-right';
    const amount = document.createElement('span');
    amount.className = 'exp-amt';
    amount.textContent = formatMoney(e.amount);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'outbox-delete';
    del.textContent = { add: 'Delete', edit: 'Discard', 'delete': 'Keep' }[type];
    del.addEventListener('click', function () { outboxListButton(item); });
    right.append(amount, del);

    row.append(left, right);
    list.appendChild(row);
  });
}

function openOutboxPanel() {
  el('outbox-panel').hidden = false;
  renderOutboxList(outboxItems());
}

function closeOutboxPanel() {
  el('outbox-panel').hidden = true;
}


// ----- Start -----

// options.onBadPasscode: what to do if the Sheet says the passcode is wrong.
// options.onChange: called whenever the outbox changes (the Dashboard redraws).
// options.onSent(item): called when an expense (or a change) has reached the Sheet.
function startOutbox(options) {
  outboxOptions = options || {};
  document.querySelectorAll('.outbox-line').forEach(function (line) {
    line.addEventListener('click', openOutboxPanel);
  });
  el('outbox-close').addEventListener('click', closeOutboxPanel);
  el('undo-button').addEventListener('click', undoNow);
  el('outbox-retry').addEventListener('click', outboxRetryAll);

  // Phone got internet back: send now.
  window.addEventListener('online', outboxSendNow);
  // App opened again from the background: update the line and send.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    renderOutbox();
    outboxSendNow();
  });
  // Another tab on this laptop changed the outbox.
  window.addEventListener('storage', function (event) {
    if (event.key === OUTBOX_KEY) renderOutbox();
  });

  renderOutbox();
  outboxSendNow();
}
