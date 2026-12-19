// The Log expense page (screen 4): type an amount, tap a category, tap Save.
//
// el, todayText, dateLabel and formatMoney are in common.js.
// Sending to the Sheet is done by the outbox (outbox.js).
// Opening and closing this page is done by app.js, through openLog and closeLog.
//
// After Save you stay here, ready for the next expense. The house icon goes
// back to the Dashboard, and a swipe from the left edge goes back to the page
// that opened Log expense. Both throw away anything half-typed.
//
// A half-typed expense is kept on the phone as a "draft" (localStorage), so
// it survives leaving the app, even if the iPhone closes it in the
// background. When you come back, app.js reopens this page with the draft.

const DRAFT_KEY = 'expenseTracker.draft';
// A draft not changed for this long is thrown away, so opening the app
// later starts on the Dashboard.
const DRAFT_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes
let restoringDraft = false; // true while a draft is put back (don't re-save it then)

let selectedCategory = '';
let isRefund = false;
let dateTouched = false;   // true if you picked a date other than today
let savedTimer = null;     // puts the Save button back after "Saved ✓"
let lastSavedAt = 0;       // to ignore a double tap on Save
let logOnClose = null;     // set by app.js: shows the Dashboard again

// The small line above Save. Only used for problems, so it's red.
function showMessage(text) {
  el('message').textContent = text;
  el('message').className = 'message' + (text ? ' error' : '');
}


// ----- Opening and closing -----

/**
 * Opens the page. The keyboard doesn't open by itself: it appears only when
 * you tap the amount, Description or Tag.
 */
function openLog() {
  showMessage('');
}

// Leaving the page (the house icon, or swiping back from the left edge):
// throw away anything half-typed. app.js then shows the next page.
function leaveLog() {
  document.activeElement.blur(); // close the keypad
  resetForm();
  showMessage('');
}

// The house icon: leave, and go to the Dashboard.
function closeLog() {
  leaveLog();
  if (logOnClose) logOnClose();
}


// ----- The draft (a half-typed expense) -----

// True if anything has been typed, picked or changed on the form.
function logHasInput() {
  return el('amount').value !== '' || selectedCategory !== '' || isRefund || dateTouched ||
    el('description').value.trim() !== '' || el('tag').value.trim() !== '' || el('to-pay').checked;
}

// Keeps what's on the form (with the time), or forgets it if the form is empty.
function saveDraft() {
  if (restoringDraft) return;
  if (!logHasInput()) {
    localStorage.removeItem(DRAFT_KEY);
    return;
  }
  localStorage.setItem(DRAFT_KEY, JSON.stringify({
    amount: el('amount').value,
    category: selectedCategory,
    refund: isRefund,
    date: dateTouched ? el('date').value : '', // blank = today
    description: el('description').value,
    tag: el('tag').value,
    toPay: el('to-pay').checked,
    savedAt: Date.now() // when you last changed it
  }));
}

// The saved draft, or null if there's none or it's older than 30 minutes
// (an old one is thrown away).
function readDraft() {
  let draft = null;
  try {
    draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
  } catch (err) {
    draft = null;
  }
  if (draft && !(Date.now() - draft.savedAt < DRAFT_MAX_AGE_MS)) {
    localStorage.removeItem(DRAFT_KEY);
    draft = null;
  }
  return draft;
}

/**
 * Coming back to the app while it was still open: if the half-typed expense
 * on the form is older than 30 minutes, clear it. Returns true if it did.
 */
function dropOldDraft() {
  if (!logHasInput() || readDraft()) return false;
  resetForm();
  return true;
}

// Puts a saved draft back on the form. Returns true if there was one
// (less than 30 minutes old).
function restoreDraft() {
  const draft = readDraft();
  if (!draft) return false;

  // While putting it back, don't save: that would reset its time.
  restoringDraft = true;
  el('amount').value = draft.amount || '';
  selectedCategory = draft.category || '';
  markSelected();
  isRefund = !!draft.refund;
  setRefund(isRefund);
  setDate(draft.date || todayText());
  dateTouched = !!draft.date && draft.date !== todayText();
  el('description').value = draft.description || '';
  el('tag').value = draft.tag || '';
  el('to-pay').checked = !!draft.toPay;
  updateSaveButton();
  restoringDraft = false;
  return logHasInput();
}


// ----- Categories -----

const CHECK_ICON = '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>';

// Draws the category buttons. app.js calls this whenever the Budgets tab
// has been read.
function setLogCategories(categories) {
  // If the picked category was removed from the Budgets tab, unpick it.
  if (!categories.some(function (c) { return c.name === selectedCategory; })) selectedCategory = '';

  const box = el('categories');
  box.innerHTML = '';
  categories.forEach(function (category) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cat';
    button.dataset.name = category.name;
    button.textContent = category.name;
    button.addEventListener('click', function () {
      selectCategory(category.name);
    });
    box.appendChild(button);
  });
  markSelected();
}

// Turns the picked category green with a check, and all the others back.
function markSelected() {
  document.querySelectorAll('.cat').forEach(function (button) {
    const on = button.dataset.name === selectedCategory;
    button.classList.toggle('selected', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    const icon = button.querySelector('.icon');
    if (on && !icon) button.insertAdjacentHTML('afterbegin', CHECK_ICON);
    if (!on && icon) icon.remove();
  });
}

function selectCategory(name) {
  selectedCategory = name;
  markSelected();
  saveDraft();
  showMessage('');
  // Picking a category never opens the keyboard. If it's open, close it, so
  // the Save button isn't hidden behind it.
  document.activeElement.blur();
}


// ----- Amount, Expense | Refund, Save button -----

/**
 * Turns what you typed into a number of dollars, or null if it isn't one.
 * '12.34', '$12.34' and '12' work. Commas aren't allowed, so '12,34' can't
 * quietly turn into 1234.
 */
function parseAmount(text) {
  const cleaned = text.replace(/[$\s]/g, '');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  return amount > 0 ? amount : null;
}

// Keeps a "$" in front of what you type, like the big number in the design.
function onAmountInput() {
  const typed = el('amount').value.replace(/[^\d.,]/g, '');
  el('amount').value = typed ? '$' + typed : '';
  updateSaveButton();
}

// The Save button shows the amount: "Save $18.50" (or "Save −$18.50" for a refund).
function updateSaveButton() {
  clearTimeout(savedTimer);
  const amount = parseAmount(el('amount').value);
  el('save').textContent = amount === null ? 'Save' : 'Save ' + formatMoney(isRefund ? -amount : amount);
}

function setRefund(on) {
  isRefund = on;
  el('kind-expense').classList.toggle('on', !on);
  el('kind-expense').setAttribute('aria-pressed', on ? 'false' : 'true');
  el('kind-refund').classList.toggle('on', on);
  el('kind-refund').setAttribute('aria-pressed', on ? 'true' : 'false');
  updateSaveButton();
  saveDraft();
}


// ----- Date -----

function setDate(text) {
  el('date').value = text;
  el('date-text').textContent = dateLabel(text);
}

// The iPhone's date picker has a Reset button that empties the date.
// An empty date means today.
function onDateChange() {
  setDate(el('date').value || todayText());
  dateTouched = el('date').value !== todayText();
  saveDraft();
}


// ----- Saving -----

function resetForm() {
  selectedCategory = '';
  markSelected();
  el('amount').value = '';
  setRefund(false);
  setDate(todayText());
  dateTouched = false;
  el('description').value = '';
  el('tag').value = '';
  el('to-pay').checked = false;
  updateSaveButton();
  saveDraft(); // the form is empty now, so this forgets the draft
}

function saveExpense(event) {
  event.preventDefault(); // stop the browser from reloading the page

  // A second tap right after saving is ignored.
  if (Date.now() - lastSavedAt < 1000) return;

  if (!selectedCategory) {
    showMessage('Pick a category.');
    return;
  }
  const amount = parseAmount(el('amount').value);
  if (amount === null) {
    showMessage('Type an amount, like 12.34.'); // (no keyboard: tap the amount to type it)
    return;
  }

  const expense = {
    category: selectedCategory,
    amount: isRefund ? -amount : amount,
    date: el('date').value || todayText(),
    description: el('description').value.trim(),
    tag: el('tag').value.trim(),
    toPay: el('to-pay').checked
  };

  // The expense is kept on this phone and sent to the Sheet in the background,
  // so "Saved ✓" shows straight away. See outbox.js.
  outboxAdd(expense);
  lastSavedAt = Date.now();

  // Stay on this page, cleared and ready for the next expense. The keyboard
  // closes so you can see "Saved ✓"; tap the amount to type the next one.
  document.activeElement.blur();
  showMessage('');
  resetForm();
  el('save').textContent = 'Saved ✓';
  savedTimer = setTimeout(updateSaveButton, 2000);
}


// ----- Start -----

el('expense-form').addEventListener('submit', saveExpense);
el('log-home').addEventListener('click', closeLog);
el('amount').addEventListener('input', onAmountInput);
// Typing in any box (or flipping the switch) updates the draft.
el('expense-form').addEventListener('input', saveDraft);
el('expense-form').addEventListener('change', saveDraft);
el('kind-expense').addEventListener('click', function () { setRefund(false); });
el('kind-refund').addEventListener('click', function () { setRefund(true); });
el('date').addEventListener('change', onDateChange);
el('date').addEventListener('input', onDateChange);

// On a laptop, clicking the invisible date box doesn't open the calendar by
// itself, so open it. (On iPhone a tap already opens the date picker.)
el('date').addEventListener('click', function () {
  if (!window.matchMedia('(pointer: fine)').matches) return;
  try {
    el('date').showPicker();
  } catch (err) {
    // Older browsers don't have showPicker. Nothing to do.
  }
});

// Start with an empty form. (app.js puts a draft back, if there is one.)
// Nothing here may call saveDraft, or it would erase that draft first.
setDate(todayText());
updateSaveButton();

// A home-screen app can stay open in the background for days. When you come
// back to it, move the date to today, unless you picked a date yourself.
// Either way, redo the label ("Today" may now be "Yesterday").
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') return;
  setDate(dateTouched ? el('date').value : todayText());
});
