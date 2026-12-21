// The Log expense page (screen 4): type an amount, tap a category, tap Save.
//
// The Expense | Income switch under the amount turns it into Log income
// (screen 5): a green amount, 4 source tiles instead of the categories, and
// only Description and Date. The switch, the grid and Save stay in the same
// spot in both modes (style.css). The + button always opens it
// as Log expense; after saving it stays in the mode you were in. Switching
// keeps the amount, description and date; the category and the source each
// stay picked in their own mode.
//
// The same page is the Edit expense page: tapping a row under "Spent" on an
// Expense list opens it with that expense filled in (openEdit), titled
// "Edit expense", with "Save changes" and a trash icon. A row on the income
// list opens it as Edit income (openEditIncome), in Income mode. Neither has
// the switch. Edits are never kept as a draft: leaving the page, or 30
// minutes away, drops them.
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

// The income sources, with their icons (index.html). They live here in the
// app, not in the Sheet: the design is exactly these 4 tiles. The Sheet's
// Source column takes any text.
const SOURCES = [
  { name: 'Paycheck', icon: 'i-briefcase' },
  { name: 'Bonus', icon: 'i-star' },
  { name: 'Side income', icon: 'i-store' },
  { name: 'Other', icon: 'i-dots' }
];

let mode = 'expense';      // 'expense' or 'income' (the switch under the amount)
let selectedCategory = '';
let selectedSource = '';
let dateTouched = false;   // true if you picked a date other than today
let editing = null;        // the expense (or income) being edited, or null on Log expense
let editingKind = 'expense'; // what's being edited: 'expense' or 'income'
// An old row can have a negative amount (a refund, from before Refund was
// dropped). Editing it shows "−$12.00" in green and keeps it negative.
let amountSign = 1;
let savedTimer = null;     // puts the Save button back after "Saved ✓"
let lastSavedAt = 0;       // to ignore a double tap on Save
let logOnClose = null;     // set by app.js: shows the Dashboard again
let logOnEditDone = null;  // set by app.js: after Save changes, shows the list again

// The small line above Save. Only used for problems, so it's red.
function showMessage(text) {
  el('message').textContent = text;
  el('message').className = 'message' + (text ? ' error' : '');
}


// ----- Opening and closing -----

/**
 * Opens the page (the + button), always as Log expense. The keyboard doesn't
 * open by itself: it appears only when you tap the amount, Description or Tag.
 */
function openLog() {
  setMode('expense');
  showMessage('');
}

/**
 * Switches the page between Log expense and Log income. The look changes
 * through the class "income-mode" on the page (style.css); what you typed
 * stays.
 */
function setMode(newMode) {
  mode = newMode === 'income' ? 'income' : 'expense';
  const income = mode === 'income';
  el('log-view').classList.toggle('income-mode', income);
  if (!editing) el('log-title').textContent = income ? 'Log income' : 'Log expense';
  el('pick-label').textContent = income ? 'Source' : 'Category';
  el('amount').classList.toggle('income', income);
  el('kind-expense').classList.toggle('on', !income);
  el('kind-expense').setAttribute('aria-pressed', income ? 'false' : 'true');
  el('kind-income').classList.toggle('on', income);
  el('kind-income').setAttribute('aria-pressed', income ? 'true' : 'false');
  updateSaveButton();
}

// Tapping Expense or Income in the switch. Like picking a category, it
// never opens the keyboard, and closes it if it's open.
function onKindTap(newMode) {
  if (newMode === mode) return;
  setMode(newMode);
  showMessage('');
  saveDraft();
  document.activeElement.blur();
}

/**
 * Opens the page as Edit expense, with everything about this expense filled
 * in. Like Log expense, the keyboard doesn't open by itself.
 */
function openEdit(expense) {
  editing = expense; // first, so nothing below saves the form as a draft
  editingKind = 'expense';
  amountSign = expense.amount < 0 ? -1 : 1;
  setMode('expense');
  selectedSource = '';
  markSources();
  el('kind-switch').hidden = true; // no Expense | Income switch on Edit
  el('log-title').textContent = 'Edit expense';
  el('log-delete').hidden = false;
  el('log-delete').setAttribute('aria-label', 'Delete expense');
  el('amount').classList.toggle('negative', amountSign < 0);

  selectedCategory = expense.category;
  markSelected();
  setAmount(Math.abs(expense.amount).toFixed(2), true); // "$1,000.00"
  setDate(expense.date);
  dateTouched = false;
  el('description').value = expense.description || '';
  el('tag').value = expense.tag || '';
  el('to-pay').checked = !!expense.toPay;
  updateSaveButton();
  showMessage('');
}

/**
 * Opens the page as Edit income: Income mode (green amount, source tiles,
 * Description and Date), titled "Edit income", with "Save changes" and the
 * trash icon, and no switch. A source that isn't one of the 4 tiles (typed
 * by hand in the Sheet) shows no tile picked, and is kept unless you tap one.
 */
function openEditIncome(income) {
  editing = income; // first, so nothing below saves the form as a draft
  editingKind = 'income';
  amountSign = income.amount < 0 ? -1 : 1;
  setMode('income');
  el('kind-switch').hidden = true;
  el('log-title').textContent = 'Edit income';
  el('log-delete').hidden = false;
  el('log-delete').setAttribute('aria-label', 'Delete income');
  el('amount').classList.toggle('negative', amountSign < 0);

  selectedCategory = '';
  markSelected();
  selectedSource = income.source;
  markSources();
  setAmount(Math.abs(income.amount).toFixed(2), true); // "$1,000.00"
  setDate(income.date);
  dateTouched = false;
  el('description').value = income.description || '';
  el('tag').value = '';
  el('to-pay').checked = false;
  updateSaveButton();
  showMessage('');
}

// True while the page is Edit expense or Edit income.
function isEditing() {
  return editing !== null;
}

// Leaving the page (the house icon, or swiping back from the left edge):
// throw away anything half-typed or half-edited. app.js then shows the next page.
function leaveLog() {
  document.activeElement.blur(); // close the keypad
  editing = null;
  editingKind = 'expense';
  amountSign = 1;
  el('log-delete').hidden = true;
  el('kind-switch').hidden = false;
  el('amount').classList.remove('negative');
  setMode('expense'); // the next + opens Log expense
  resetForm();
  showMessage('');
}

// The house icon: leave, and go to the Dashboard.
function closeLog() {
  leaveLog();
  if (logOnClose) logOnClose();
}


// ----- The draft (a half-typed expense) -----

// True if anything has been typed, picked or changed on the form. (Only
// switching to Income doesn't count: there's nothing to lose.)
function logHasInput() {
  return amountRaw !== '' || selectedCategory !== '' || selectedSource !== '' || dateTouched ||
    el('description').value.trim() !== '' || el('tag').value.trim() !== '' || el('to-pay').checked;
}

// Keeps what's on the form (with the time), or forgets it if the form is empty.
// An edit is never kept: it would come back as a new expense.
function saveDraft() {
  if (restoringDraft || editing) return;
  if (!logHasInput()) {
    localStorage.removeItem(DRAFT_KEY);
    return;
  }
  localStorage.setItem(DRAFT_KEY, JSON.stringify({
    mode: mode,
    amount: amountRaw, // plain, like '1250.5'
    category: selectedCategory,
    source: selectedSource,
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
  if (editing || !logHasInput() || readDraft()) return false;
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
  setMode(draft.mode); // a draft from before Income had no mode: Expense
  setAmount(cleanAmountText(draft.amount || ''), false); // also reads older drafts like '$12.34'
  selectedCategory = draft.category || '';
  markSelected();
  selectedSource = draft.source || '';
  markSources();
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


// ----- Sources (Log income) -----

// Draws the 4 source tiles, each an icon over its name. Called once at the start.
function drawSources() {
  const box = el('sources');
  box.innerHTML = '';
  SOURCES.forEach(function (source) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tile';
    button.dataset.name = source.name;
    button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#' + source.icon + '"/></svg>';
    const label = document.createElement('span');
    label.textContent = source.name;
    button.appendChild(label);
    button.addEventListener('click', function () {
      selectSource(source.name);
    });
    box.appendChild(button);
  });
  markSources();
}

// Turns the picked tile green (no check mark), and all the others back.
function markSources() {
  document.querySelectorAll('.tile').forEach(function (button) {
    const on = button.dataset.name === selectedSource;
    button.classList.toggle('selected', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

// Like picking a category: never opens the keyboard, and closes it if open.
function selectSource(name) {
  selectedSource = name;
  markSources();
  saveDraft();
  showMessage('');
  document.activeElement.blur();
}


// ----- Amount, Save button -----
//
// The amount box (Log expense, Log income, Edit expense, Edit income) shows
// "$1,250.5" while you type, but the app keeps what you typed as plain text,
// amountRaw: "1250.5" (digits and at most one "."). Every key goes through
// onAmountKey, which always works at the end: a digit is added, delete
// removes the last digit (and with it any comma that's no longer needed).
// The commas are only on the screen: saving uses amountRaw, so the Sheet
// gets a plain number (1250.5). The blinking cursor is hidden (style.css),
// and tapping the amount never puts it in the middle.
//   - Empty: the grey "$0.00" placeholder; the first digit replaces it.
//   - No leading zeros ("5" -> "$5"); one decimal point, at most 2 digits
//     after it; at most 9 digits before it.
//   - "." or "," is the decimal point (a decimal keypad in some countries,
//     like Spain, has "," instead of ".").
//   - Leaving the box (or Save) shows two decimals: "$1,000.5" -> "$1,000.50".
//     Coming back to it takes off the decimals that leaving added, so you
//     can keep typing.

let amountRaw = '';        // what you typed: '', '1250', '1250.5' ...
let amountPadded = false;  // true if leaving the box added zeros (".00", "0")
let amountBeforePad = '';  // amountRaw before those zeros were added

const AMOUNT_MAX_DIGITS = 9; // before the decimal point

/**
 * Turns an amount into a number of dollars, or null if it isn't one (or is
 * 0). Takes amountRaw ('1250.5'), and also older text like '$1,250.50' (a
 * draft saved before commas): "$", spaces, commas and the minus are ignored.
 * Always positive: the "−" of an old negative row is kept separately
 * (amountSign).
 */
function parseAmount(text) {
  const cleaned = String(text).replace(/[$\s,−-]/g, '');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  return amount > 0 ? amount : null;
}

// What goes in front of the amount: "$", or "−$" when editing a negative row.
function amountPrefix() {
  return amountSign < 0 ? '−$' : '$';
}

// '1250.5' -> '$1,250.5' (commas in the dollar part only). '' stays '' (the
// grey "$0.00" placeholder shows).
function formatAmountText(raw) {
  if (raw === '') return '';
  const parts = raw.split('.');
  const dollars = (parts[0] || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return amountPrefix() + dollars + (parts.length > 1 ? '.' + parts[1] : '');
}

// Plain text from anything typed or pasted: digits and the first "." (or
// ","), no leading zeros. '$1,250.50' -> '1250.50'. Used for old drafts and
// pastes; typing goes through onAmountKey.
function cleanAmountText(text) {
  let raw = '';
  String(text).split('').forEach(function (c) { raw = addAmountChar(raw, c, true); });
  return raw;
}

/**
 * One character typed at the end of raw. A digit is added (no leading zero,
 * at most 2 decimals, at most 9 dollar digits). "." or "," starts the
 * decimals (once). Anything else is ignored.
 * commaIsThousands: true when reading text that has the app's own commas
 * ('$1,250.50'), so "," is skipped instead of starting the decimals.
 */
function addAmountChar(raw, c, commaIsThousands) {
  if (/\d/.test(c)) {
    const dot = raw.indexOf('.');
    if (dot !== -1) return raw.length - dot - 1 >= 2 ? raw : raw + c;
    if (raw === '0') return c;                 // no leading zero: "05" -> "5"
    return raw.length >= AMOUNT_MAX_DIGITS ? raw : raw + c;
  }
  if (c === '.' || (c === ',' && !commaIsThousands)) {
    if (raw.indexOf('.') !== -1) return raw;   // one decimal point
    return (raw === '' ? '0' : raw) + '.';     // "." first -> "$0."
  }
  return raw;
}

// Puts amountRaw on the screen and updates the Save button.
function showAmount() {
  el('amount').value = formatAmountText(amountRaw);
  keepCaretAtEnd();
  updateSaveButton();
}

// Sets the amount from outside (opening Edit, a draft, clearing the form).
// padded: the text already has decimals that the app added ("1000.00" for a
// saved 1000), which coming back to the box takes off again.
function setAmount(raw, padded) {
  amountRaw = raw;
  amountPadded = !!padded;
  amountBeforePad = padded ? unpadAmount(raw) : raw;
  showAmount();
}

// '1000.00' -> '1000', '12.50' -> '12.5' (the zeros leaving the box adds).
function unpadAmount(raw) {
  return raw.indexOf('.') === -1 ? raw : raw.replace(/0+$/, '').replace(/\.$/, '');
}

// Two decimals: '1000' -> '1000.00', '1000.5' -> '1000.50', '0.' -> '0.00'.
function padAmount(raw) {
  if (raw === '') return raw;
  const dot = raw.indexOf('.');
  if (dot === -1) return raw + '.00';
  return raw + '00'.slice(0, 2 - (raw.length - dot - 1));
}

// Leaving the box (or Save): show two decimals.
function onAmountBlur() {
  if (amountRaw === '' || amountPadded) return;
  const padded = padAmount(amountRaw);
  if (padded !== amountRaw) {
    amountBeforePad = amountRaw;
    amountRaw = padded;
    amountPadded = true;
    showAmount();
  }
}

// Coming back to the box: take off the decimals leaving it added, so you can
// keep typing ("$1,000.00" -> "$1,000"); decimals you typed yourself stay.
function onAmountFocus() {
  if (amountPadded) {
    amountRaw = amountBeforePad;
    amountPadded = false;
    showAmount();
  }
  setTimeout(keepCaretAtEnd, 0); // after the iPhone places the cursor where you tapped
}

/**
 * Every key in the amount box (the "beforeinput" event: before the browser
 * changes the text). The browser is stopped, and the change is made to
 * amountRaw instead, always at the end:
 *   - typing (or pasting): each character is added at the end
 *   - delete: removes the last digit; delete-word/line (on a laptop): clears it
 */
function onAmountKey(event) {
  const type = event.inputType || '';
  if (type.indexOf('insert') !== 0 && type.indexOf('delete') !== 0) return; // e.g. undo: let the fallback tidy up
  event.preventDefault();
  amountPadded = false;
  if (type === 'deleteContentBackward' || type === 'deleteContentForward') {
    amountRaw = amountRaw.slice(0, -1);
  } else if (type.indexOf('delete') === 0) {
    amountRaw = '';
  } else {
    const text = event.data != null ? event.data
      : (event.dataTransfer ? event.dataTransfer.getData('text/plain') : '');
    // A paste can hold thousands commas ('$1,250.50': a "," followed by 3
    // digits); a single "," key is the decimal point.
    const commaIsThousands = /,\d{3}/.test(String(text));
    String(text).split('').forEach(function (c) { amountRaw = addAmountChar(amountRaw, c, commaIsThousands); });
  }
  showAmount();
  saveDraft();
}

// A change the browser made anyway (if it didn't let onAmountKey stop it):
// read the box again, keep only what makes an amount, and show it properly.
function onAmountInput() {
  const shown = formatAmountText(amountRaw);
  if (el('amount').value === shown) return;
  amountRaw = cleanAmountText(el('amount').value);
  amountPadded = false;
  showAmount();
}

// Puts the (hidden) cursor at the very end, so typing always happens there.
function keepCaretAtEnd() {
  const box = el('amount');
  if (document.activeElement !== box) return;
  const end = box.value.length;
  if (box.selectionStart !== end || box.selectionEnd !== end) {
    try { box.setSelectionRange(end, end); } catch (err) { /* nothing to do */ }
  }
}

// The Save button shows the amount: "Save $1,250.50" (expense or income).
// On Edit: "Save changes".
function updateSaveButton() {
  clearTimeout(savedTimer);
  if (editing) {
    el('save').textContent = 'Save changes';
    return;
  }
  const amount = parseAmount(amountRaw);
  el('save').textContent = amount === null ? 'Save' : 'Save ' + formatMoney(amount);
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

// Empties the form. The mode stays (after saving an income, you're still on
// Log income).
function resetForm() {
  selectedCategory = '';
  markSelected();
  selectedSource = '';
  markSources();
  setAmount('', false);
  setDate(todayText());
  dateTouched = false;
  el('description').value = '';
  el('tag').value = '';
  el('to-pay').checked = false;
  updateSaveButton();
  saveDraft(); // the form is empty now, so this forgets the draft
}

// Just the values the Sheet keeps for an expense (no ID).
function expenseValues(e) {
  return {
    category: e.category,
    amount: e.amount,
    date: e.date,
    description: String(e.description || '').trim(),
    tag: String(e.tag || '').trim(),
    toPay: !!e.toPay
  };
}

// True if two expenses have the same values (amounts compared in cents).
function sameExpense(a, b) {
  const x = expenseValues(a);
  const y = expenseValues(b);
  return x.category === y.category && Math.round(x.amount * 100) === Math.round(y.amount * 100) &&
    x.date === y.date && x.description === y.description && x.tag === y.tag && x.toPay === y.toPay;
}

// Just the values the Sheet keeps for an income (no ID).
function incomeValues(i) {
  return {
    source: i.source,
    amount: i.amount,
    date: i.date,
    description: String(i.description || '').trim()
  };
}

// True if two incomes have the same values (amounts compared in cents).
function sameIncome(a, b) {
  const x = incomeValues(a);
  const y = incomeValues(b);
  return x.source === y.source && Math.round(x.amount * 100) === Math.round(y.amount * 100) &&
    x.date === y.date && x.description === y.description;
}

function saveExpense(event) {
  event.preventDefault(); // stop the browser from reloading the page

  // A second tap right after saving is ignored.
  if (Date.now() - lastSavedAt < 1000) return;

  // Saving shows two decimals, like leaving the box ("$1,000.5" -> "$1,000.50").
  onAmountBlur();

  // Log income: goes to the Income tab through the outbox, the same way as
  // an expense (instant "Saved ✓", works with no internet).
  if (mode === 'income') {
    if (!selectedSource) {
      showMessage('Pick a source.');
      return;
    }
    const incomeAmount = parseAmount(amountRaw);
    if (incomeAmount === null) {
      showMessage('Type an amount, like 12.34.');
      return;
    }
    const income = {
      source: selectedSource,
      amount: amountSign * incomeAmount,
      date: el('date').value || todayText(),
      description: el('description').value.trim()
    };
    // Edit income: like Edit expense, the change goes through the outbox and
    // you go back to the income list. Nothing changed: nothing is sent.
    if (editing) {
      if (!sameIncome(editing, income)) outboxEdit(editing.id, income, incomeValues(editing), 'income');
      leaveLog();
      if (logOnEditDone) logOnEditDone();
      return;
    }
    outboxAdd(income, 'income');
    showSaved(); // stays on Log income, ready for the next one
    return;
  }

  if (!selectedCategory) {
    showMessage('Pick a category.');
    return;
  }
  const amount = parseAmount(amountRaw);
  if (amount === null) {
    showMessage('Type an amount, like 12.34.'); // (no keyboard: tap the amount to type it)
    return;
  }

  const expense = {
    category: selectedCategory,
    amount: amountSign * amount, // an old negative row stays negative
    date: el('date').value || todayText(),
    description: el('description').value.trim(),
    tag: el('tag').value.trim(),
    toPay: el('to-pay').checked
  };

  // Edit expense: the change goes through the outbox (like a new expense),
  // so the list shows it at once. Nothing changed: nothing is sent.
  // Either way, back to the list.
  if (editing) {
    if (!sameExpense(editing, expense)) outboxEdit(editing.id, expense, expenseValues(editing));
    leaveLog();
    if (logOnEditDone) logOnEditDone();
    return;
  }

  // The expense is kept on this phone and sent to the Sheet in the background,
  // so "Saved ✓" shows straight away. See outbox.js.
  outboxAdd(expense);
  showSaved();
}

// After Save (expense or income): stay on this page, in the same mode,
// cleared and ready for the next one. The keyboard closes so you can see
// "Saved ✓"; tap the amount to type the next one.
function showSaved() {
  lastSavedAt = Date.now();
  document.activeElement.blur();
  showMessage('');
  resetForm();
  el('save').textContent = 'Saved ✓';
  savedTimer = setTimeout(updateSaveButton, 2000);
}


// ----- Start -----

el('expense-form').addEventListener('submit', saveExpense);
el('log-home').addEventListener('click', closeLog);
// The amount box: every key goes through onAmountKey (always at the end);
// onAmountInput tidies up anything the browser changed anyway. Leaving the
// box shows two decimals; coming back takes them off. The (hidden) cursor
// is kept at the end however you tap.
el('amount').addEventListener('beforeinput', onAmountKey);
el('amount').addEventListener('input', onAmountInput);
el('amount').addEventListener('blur', onAmountBlur);
el('amount').addEventListener('focus', onAmountFocus);
['click', 'select', 'keyup'].forEach(function (name) { el('amount').addEventListener(name, keepCaretAtEnd); });
document.addEventListener('selectionchange', keepCaretAtEnd);
el('kind-expense').addEventListener('click', function () { onKindTap('expense'); });
el('kind-income').addEventListener('click', function () { onKindTap('income'); });
// Typing in any box (or flipping the switch) updates the draft.
el('expense-form').addEventListener('input', saveDraft);
el('expense-form').addEventListener('change', saveDraft);
// The trash icon on Edit expense or Edit income: delete it (no pop-up), and
// go back to the list, where it's already gone. A bar at the bottom offers
// Undo for 5 seconds; only then is the delete sent (outbox.js). Anything
// changed on the form is ignored: it's the entry as it was that gets
// deleted. (The list is shown first, so the Undo bar can sit just above its
// Total line.)
el('log-delete').addEventListener('click', function () {
  if (!editing) return;
  const entry = editing;
  const kind = editingKind;
  leaveLog();
  if (logOnEditDone) logOnEditDone();
  outboxDeleteExpense(entry.id, kind === 'income' ? incomeValues(entry) : expenseValues(entry), kind);
});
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

// Start with an empty form, as Log expense. (app.js puts a draft back, if
// there is one.) Nothing here may call saveDraft, or it would erase that
// draft first.
drawSources();
setMode('expense');
setDate(todayText());
updateSaveButton();

// A home-screen app can stay open in the background for days. When you come
// back to it, move the date to today, unless you picked a date yourself (or
// you're editing: the expense keeps its date). Either way, redo the label
// ("Today" may now be "Yesterday").
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') return;
  setDate(dateTouched || editing ? el('date').value : todayText());
});
