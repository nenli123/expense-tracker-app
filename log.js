// The log-expense page: type an amount, tap a category, tap Save.

// Categories are remembered in this browser so the page shows them instantly,
// then they're refreshed from the Budgets tab in the background.
const CATEGORIES_KEY = 'expenseTracker.categories';

// el, todayText, dateLabel and formatMoney are in common.js.
// Sending to the Sheet is done by the outbox (outbox.js).

let selectedCategory = '';
let isRefund = false;
let savedTimer = null;  // puts the Save button back after "Saved ✓"
let lastSavedAt = 0;    // to ignore a double tap on Save

// The small line above Save. Only used for problems, so it's red.
function showMessage(text) {
  el('message').textContent = text;
  el('message').className = 'message' + (text ? ' error' : '');
}


// ----- Which form is showing -----

function showPasscodeForm(errorText) {
  el('expense-form').hidden = true;
  el('loading').textContent = '';
  el('passcode-form').hidden = false;
  el('passcode-message').textContent = errorText || '';
  el('passcode-message').className = 'message' + (errorText ? ' error' : '');
  el('passcode').value = '';
  el('passcode').focus();
}

function showExpenseForm() {
  el('passcode-form').hidden = true;
  el('loading').textContent = '';
  el('expense-form').hidden = false;
}

// What to do when a request fails.
function handleError(err) {
  if (err.badPasscode) {
    localStorage.removeItem(CATEGORIES_KEY);
    showPasscodeForm('Wrong passcode. Try again.');
  } else if (el('expense-form').hidden) {
    el('loading').textContent = err.message;
    el('loading').className = 'message error';
  } else {
    showMessage(err.message);
  }
}


// ----- Categories -----

const CHECK_ICON = '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>';

function renderCategories(categories) {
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
  showMessage('');
  // No amount yet: open the number keypad. Otherwise close the keypad,
  // so the Save button isn't hidden behind it.
  if (parseAmount(el('amount').value) === null) {
    el('amount').focus();
  } else {
    el('amount').blur();
  }
}

async function loadCategories() {
  const cached = JSON.parse(localStorage.getItem(CATEGORIES_KEY) || '[]');
  if (cached.length > 0) {
    renderCategories(cached);
    showExpenseForm();
  } else {
    el('loading').textContent = 'Loading categories…';
    el('loading').className = 'message';
  }

  try {
    const result = await callBackend('month');
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(result.categories));
    // If the picked category was removed from the Budgets tab, unpick it.
    const stillThere = result.categories.some(function (c) { return c.name === selectedCategory; });
    if (!stillThere) selectedCategory = '';
    renderCategories(result.categories);
    showExpenseForm();
  } catch (err) {
    // No internet but the categories are remembered: carry on. You can still
    // log expenses, and the outbox sends them when the connection is back.
    if (cached.length > 0 && !err.badPasscode) return;
    handleError(err);
  }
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
}


// ----- Saving -----

function resetForm() {
  selectedCategory = '';
  markSelected();
  el('amount').value = '';
  setRefund(false);
  setDate(todayText());
  el('description').value = '';
  el('tag').value = '';
  el('to-pay').checked = false;
  updateSaveButton();
}

function saveExpense(event) {
  event.preventDefault(); // stop the browser from reloading the page

  // A second tap right after saving (the form is empty by then) is ignored.
  if (Date.now() - lastSavedAt < 1000) return;

  if (!selectedCategory) {
    showMessage('Pick a category.');
    return;
  }
  const amount = parseAmount(el('amount').value);
  if (amount === null) {
    showMessage('Type an amount, like 12.34.');
    el('amount').focus();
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

  document.activeElement.blur(); // close the keypad
  showMessage('');
  resetForm();
  el('save').textContent = 'Saved ✓';
  savedTimer = setTimeout(updateSaveButton, 2000);
}


// ----- Start -----

el('passcode-form').addEventListener('submit', function (event) {
  event.preventDefault();
  savePasscode(el('passcode').value);
  el('passcode-form').hidden = true;
  loadCategories();
  outboxSendNow(); // anything that was waiting for the passcode
});

el('expense-form').addEventListener('submit', saveExpense);
el('amount').addEventListener('input', onAmountInput);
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

setDate(todayText());
updateSaveButton();

// A home-screen app can stay open in the background for days. When you come
// back to it, move the date to today, unless you changed it yourself.
// Either way, redo the label ("Today" may now be "Yesterday").
let lastToday = todayText();
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') return;
  const today = todayText();
  if (today !== lastToday) {
    setDate(el('date').value === lastToday ? today : el('date').value);
  }
  lastToday = today;
});

startOutbox({
  onBadPasscode: function () { handleError({ badPasscode: true }); }
});

if (getPasscode()) {
  loadCategories();
} else {
  showPasscodeForm();
}
