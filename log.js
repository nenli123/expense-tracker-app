// The log-expense page: pick a category, type an amount, Save.

// Categories are remembered in this browser so the page shows them instantly,
// then they're refreshed from the Budgets tab in the background.
const CATEGORIES_KEY = 'expenseTracker.categories';

let selectedCategory = '';

function el(id) {
  return document.getElementById(id);
}

// Today as 'yyyy-MM-dd', in this device's time zone.
function todayText() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// kind is '' (plain), 'error' or 'success'.
function showMessage(text, kind) {
  el('message').textContent = text;
  el('message').className = 'message ' + (kind || '');
}


// ----- Which form is showing -----

function showPasscodeForm(errorText) {
  el('expense-form').hidden = true;
  el('loading').textContent = '';
  el('passcode-form').hidden = false;
  el('passcode-message').textContent = errorText || '';
  el('passcode-message').className = 'message ' + (errorText ? 'error' : '');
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
    showMessage(err.message, 'error');
  }
}


// ----- Categories -----

function renderCategories(categories) {
  const box = el('categories');
  box.innerHTML = '';
  categories.forEach(function (category) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'category';
    button.textContent = category.name;
    button.setAttribute('aria-pressed', category.name === selectedCategory ? 'true' : 'false');
    button.addEventListener('click', function () {
      selectCategory(category.name);
    });
    box.appendChild(button);
  });
}

function selectCategory(name) {
  selectedCategory = name;
  document.querySelectorAll('.category').forEach(function (button) {
    button.setAttribute('aria-pressed', button.textContent === name ? 'true' : 'false');
  });
  // Jump straight to the amount, so the number keypad opens on the iPhone.
  el('amount').focus();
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
    handleError(err);
  }
}


// ----- Amount -----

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

function formatMoney(amount) {
  return (amount < 0 ? '−$' : '$') + Math.abs(amount).toFixed(2);
}


// ----- Saving -----

function resetForm() {
  selectedCategory = '';
  document.querySelectorAll('.category').forEach(function (button) {
    button.setAttribute('aria-pressed', 'false');
  });
  el('amount').value = '';
  el('refund').checked = false;
  el('date').value = todayText();
  el('description').value = '';
  el('tag').value = '';
  el('to-pay').checked = false;
  el('more').open = false;
}

async function saveExpense(event) {
  event.preventDefault(); // stop the browser from reloading the page

  if (!selectedCategory) {
    showMessage('Pick a category.', 'error');
    return;
  }
  const amount = parseAmount(el('amount').value);
  if (amount === null) {
    showMessage('Type an amount, like 12.34.', 'error');
    el('amount').focus();
    return;
  }

  const expense = {
    category: selectedCategory,
    amount: el('refund').checked ? -amount : amount,
    date: el('date').value || todayText(),
    description: el('description').value.trim(),
    tag: el('tag').value.trim(),
    toPay: el('to-pay').checked
  };

  // Turn the button off while saving, so a double tap can't save twice.
  el('save').disabled = true;
  showMessage('Saving…');
  try {
    const result = await callBackend('add', expense);
    const saved = result.expense;
    showMessage('Saved ' + formatMoney(saved.amount) + ' · ' + saved.category + ' · ' + saved.date, 'success');
    resetForm();
  } catch (err) {
    // Keep what you typed, so you can try again.
    handleError(err);
  } finally {
    el('save').disabled = false;
  }
}


// ----- Start -----

el('passcode-form').addEventListener('submit', function (event) {
  event.preventDefault();
  savePasscode(el('passcode').value);
  el('passcode-form').hidden = true;
  loadCategories();
});

el('expense-form').addEventListener('submit', saveExpense);

el('date').value = todayText();

// A home-screen app can stay open in the background for days. When you come
// back to it, move the date to today, unless you changed it yourself.
let lastToday = todayText();
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') return;
  const today = todayText();
  if (today !== lastToday && el('date').value === lastToday) {
    el('date').value = today;
  }
  lastToday = today;
});

if (getPasscode()) {
  loadCategories();
} else {
  showPasscodeForm();
}
