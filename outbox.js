// The outbox: expenses saved on this phone that haven't reached the Sheet yet,
// and changes to expenses (Edit expense) that haven't reached it yet.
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
//
// A line under the header tells you when something hasn't reached the Sheet:
// only after 10 seconds, or once a send has failed, so a normal save doesn't
// flash a warning. Tapping it opens the list.

const OUTBOX_KEY = 'expenseTracker.outbox';
const SHOW_AFTER_MS = 10000;
const RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000];

let outboxSending = false;   // true while a send is going, so only one runs at a time
let outboxInFlight = null;   // the ID of the item being sent right now
let outboxRetryTimer = null;
let outboxOptions = {};

// Each item looks like:
//   { id, type, expenseId, expense, before, savedAt, failures, error, problem }
//   type:     'add' (a new expense; items from before edits had no type) or
//             'edit' (new values for an expense)
//   id:       the item's own ID. For an add, it's also the expense's ID.
//   expenseId: for an edit, the ID of the expense it changes
//   expense:  the expense's values (date, category, description, amount,
//             tag, toPay); for an edit, the new ones
//   before:   for an edit, the values when you opened it (to count the
//             numbers right until the Sheet has the change)
//   savedAt:  when you tapped Save (milliseconds)
//   failures: how many sends failed because of the connection
//   error:    the last error message
//   problem:  true if the Sheet said no; not retried by itself

function itemType(item) {
  return item.type || 'add';
}

// The ID of the expense an item is about.
function expenseIdOf(item) {
  return itemType(item) === 'add' ? item.id : item.expenseId;
}

/**
 * An item as a change the pages can count (see pendingChanges in
 * dashboard.js): { key, type, id (the expense's ID), expense, before }.
 */
function outboxChange(item) {
  return { key: item.id, type: itemType(item), id: expenseIdOf(item), expense: item.expense, before: item.before };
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

// Puts an expense in the outbox and starts sending it.
function outboxAdd(expense) {
  const items = outboxItems();
  items.push({ id: newId(), expense: expense, savedAt: Date.now(), failures: 0, error: '', problem: false });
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
 */
function outboxEdit(expenseId, expense, before) {
  const items = outboxItems();
  const last = items.filter(function (i) { return expenseIdOf(i) === expenseId; }).pop();
  if (last && last.id !== outboxInFlight) {
    // A fresh start: the Sheet may accept the new values even if it said no
    // to the old ones.
    writeOutbox(items.map(function (i) {
      return i.id === last.id ? Object.assign({}, i, { expense: expense, failures: 0, error: '', problem: false }) : i;
    }));
  } else {
    items.push({ id: newId(), type: 'edit', expenseId: expenseId, expense: expense, before: before,
      savedAt: Date.now(), failures: 0, error: '', problem: false });
    writeOutbox(items);
  }
  setTimeout(renderOutbox, SHOW_AFTER_MS + 500);
  outboxSendNow();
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
    // edit whose add the Sheet said no to), so changes arrive in order.
    const tried = {};
    for (;;) {
      const items = outboxItems();
      const item = items.find(function (i, n) {
        if (i.problem || tried[i.id]) return false;
        return !items.slice(0, n).some(function (e) { return expenseIdOf(e) === expenseIdOf(i); });
      });
      if (!item) break;
      tried[item.id] = true;
      outboxInFlight = item.id;

      try {
        if (itemType(item) === 'edit') {
          await callBackend('edit', Object.assign({}, item.expense, { id: item.expenseId }));
        } else {
          await callBackend('add', Object.assign({}, item.expense, { id: item.id }));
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

function outboxDelete(id) {
  const item = outboxItems().find(function (i) { return i.id === id; });
  if (!item) return;
  // (Step 4 replaces this pop-up with Undo.)
  const ok = window.confirm(itemType(item) === 'edit'
    ? 'Discard this change? The Sheet keeps the expense as it was.'
    : "Delete this expense? It hasn't reached the Sheet, so it will be gone for good.");
  if (ok) writeOutbox(outboxItems().filter(function (i) { return i.id !== id; }));
}

// "1 expense", "2 changes": changes if any item is an edit.
function itemsText(list) {
  const word = list.every(function (i) { return itemType(i) === 'add'; }) ? 'expense' : 'change';
  return list.length + ' ' + word + (list.length === 1 ? '' : 's');
}


// ----- The line under the header, and the list -----

function renderOutbox() {
  const items = outboxItems();
  const now = Date.now();
  const problemItems = items.filter(function (i) { return i.problem; });
  const problems = problemItems.length;
  const late = items.filter(function (i) {
    return !i.problem && (i.failures > 0 || now - i.savedAt > SHOW_AFTER_MS);
  }).length;

  // Every page has its own copy of the line, under its header.
  document.querySelectorAll('.outbox-line').forEach(function (line) {
    if (problems > 0) {
      // Mention the waiting ones too, so they aren't hidden behind the problem.
      const waiting = items.length - problems;
      line.textContent = itemsText(problemItems) + (problems === 1 ? ' needs' : ' need') + ' attention' +
        (waiting > 0 ? ', ' + waiting + ' waiting' : '') + ' ›';
      line.className = 'outbox-line problem';
      line.hidden = false;
    } else if (late > 0) {
      line.textContent = itemsText(items) + ' not in the Sheet yet ›';
      line.className = 'outbox-line';
      line.hidden = false;
    } else {
      line.hidden = true;
    }
  });

  if (!el('outbox-panel').hidden) renderOutboxList(items);
  if (outboxOptions.onChange) outboxOptions.onChange();
}

function renderOutboxList(items) {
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
    const isEdit = itemType(item) === 'edit';
    const row = document.createElement('div');
    row.className = 'exp' + (e.amount < 0 ? ' refund' : '');

    const left = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'exp-name';
    name.textContent = e.description || e.category;
    const date = document.createElement('div');
    date.className = 'exp-date';
    // A change says so: "Change · Today, Dec 19 · Groceries".
    date.textContent = (isEdit ? 'Change · ' : '') + dateLabel(e.date) + ' · ' + e.category;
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
    del.textContent = isEdit ? 'Discard' : 'Delete';
    del.addEventListener('click', function () { outboxDelete(item.id); });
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
