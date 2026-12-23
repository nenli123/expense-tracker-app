// The Category page (screen 2): one group, like Food. The group's summary
// and ring, one card per category, then "Recent in Food".
// The Expense list (screen 3): one category, like Drinks. Its summary and
// ring, "Coming up" (recurring bills still due), "Spent", and "Total spent".
//
// The numbers follow the same rules as the Dashboard (dashboard.js): Used =
// Spent + Upcoming, Left = Budget - Used, and expenses still on this phone
// count straight away.

const RECENT_COUNT = 3; // how many rows "Recent in [group]" shows

// A category's budget, spent and upcoming for the month.
function categoryNumbers(data, monthExpenses, name) {
  const category = data.categories.find(function (c) { return c.name === name; });
  const isThis = function (item) { return item.category === name; };
  return {
    name: name,
    budget: category ? category.budget : 0,
    spent: sumAmounts(monthExpenses.filter(isThis)),
    upcoming: sumAmounts(data.upcoming.filter(isThis))
  };
}

/**
 * One "Recent" row, exactly like an Expense list row: the description on
 * top, "Eating out · Dec 14" under it (with the repeat icon for a Recurring
 * one), the amount on the right. With no description, the category is the
 * name and the date stands alone under it. A long name ends in "…"
 * (style.css). Refunds are green. The last row has no divider (isLast).
 * Tapping it opens that category's Expense list (data-category).
 */
function recentHtml(expense, isLast) {
  const description = String(expense.description || '').trim();
  const name = description || expense.category;
  const meta = (description ? expense.category + ' · ' : '') + shortDate(expense.date);
  const recurring = expense.tag === 'Recurring';
  return '<button type="button" class="exp tap' + (expense.amount < 0 ? ' refund' : '') + (isLast ? ' last' : '') +
    '" data-category="' + escapeHtml(expense.category) + '">' +
    '<span class="exp-text">' +
      '<span class="exp-name">' + escapeHtml(name) + '</span>' +
      '<span class="exp-date">' + escapeHtml(meta) + (recurring ? REPEAT_ICON : '') + '</span>' +
    '</span>' +
    '<span class="exp-amt">' + formatMoney(expense.amount) + '</span>' +
    '</button>';
}

/**
 * Draws the Category page for a group ('Food'). data is the shown month's
 * answer from the Sheet, or null while it's loading.
 */
function renderCategoryPage(group, data, pending) {
  if (!data) {
    el('cat-summary').innerHTML = '';
    el('cat-cards').innerHTML = '';
    el('cat-recent-label').textContent = '';
    el('cat-recent').innerHTML = '';
    return;
  }

  const monthExpenses = expensesForMonth(data, pending);
  const names = monthlyCategoriesIn(data.categories, group);
  const cards = names.map(function (name) { return categoryNumbers(data, monthExpenses, name); });

  el('cat-summary').innerHTML = summaryHtml(group,
    sumAmounts(cards.map(function (c) { return { amount: c.budget }; })),
    sumAmounts(cards.map(function (c) { return { amount: c.spent }; })),
    sumAmounts(cards.map(function (c) { return { amount: c.upcoming }; })));

  el('cat-cards').innerHTML = cards.map(function (card) { return cardHtml(card, 'data-category'); }).join('');

  // The newest few across the group (the list is already newest first).
  const recent = monthExpenses
    .filter(function (e) { return names.indexOf(e.category) !== -1; })
    .slice(0, RECENT_COUNT);
  el('cat-recent-label').textContent = 'Recent in ' + group;
  el('cat-recent').innerHTML = recent.length > 0
    ? recent.map(function (e, i) { return recentHtml(e, i === recent.length - 1); }).join('')
    : '<p class="empty-note">Nothing yet</p>';
}


// ----- Expense list (screen 3) -----

const REPEAT_ICON = ' <svg class="icon" aria-label="Recurring"><use href="#i-repeat"/></svg>';

/**
 * One row: the name, with the date under it, and the amount on the right.
 * kind: 'upcoming' (lighter, always recurring) or 'spent'.
 * With no description, the category is the name.
 * A Spent row is a button: tapping it opens Edit expense (app.js finds the
 * expense by its data-id). A Coming up row isn't in the Sheet yet, so it
 * can't be edited and isn't a button.
 */
function expenseRowHtml(item, kind, isLast) {
  const recurring = kind === 'upcoming' || item.tag === 'Recurring';
  const tappable = kind === 'spent';
  const classes = 'exp' +
    (tappable ? ' tap' : '') +
    (kind === 'upcoming' ? ' upcoming' : '') +
    (kind === 'spent' && item.amount < 0 ? ' refund' : '') +
    (isLast ? ' last' : '');
  const name = String(item.description || '').trim() || item.category;
  const inside =
    '<span class="exp-text">' +
      '<span class="exp-name">' + escapeHtml(name) + '</span>' +
      '<span class="exp-date">' + shortDate(item.date) + (recurring ? REPEAT_ICON : '') + '</span>' +
    '</span>' +
    '<span class="exp-amt">' + formatMoney(item.amount) + '</span>';
  return tappable
    ? '<button type="button" class="' + classes + '" data-id="' + escapeHtml(item.id) + '">' + inside + '</button>'
    : '<div class="' + classes + '">' + inside + '</div>';
}

/**
 * Draws the Expense list for a category ('Drinks'). data is the shown
 * month's answer from the Sheet, or null while it's loading.
 */
function renderExpenseList(categoryName, data, pending) {
  // The headline runs edge to edge, like the Dashboard's. (The income list
  // shares this spot and keeps the inset: see renderIncomeList.)
  el('list-summary').className = 'summary full';
  if (!data) {
    el('list-summary').innerHTML = '';
    el('list-items').innerHTML = '';
    el('list-total').hidden = true;
    return;
  }

  const monthExpenses = expensesForMonth(data, pending);
  const n = categoryNumbers(data, monthExpenses, categoryName);
  el('list-summary').innerHTML = summaryHtml(categoryName, n.budget, n.spent, n.upcoming);

  const isThis = function (item) { return item.category === categoryName; };
  // The Sheet sends upcoming bills soonest first, and expenses newest first.
  const upcoming = data.upcoming.filter(isThis);
  const spent = monthExpenses.filter(isThis);

  let html = '';
  // "Coming up" only shows when something is still due.
  if (upcoming.length > 0) {
    html += '<div class="section"><span>Coming up</span><span>' + formatMoney(sumAmounts(upcoming)) + '</span></div>';
    html += upcoming.map(function (u, i) { return expenseRowHtml(u, 'upcoming', i === upcoming.length - 1); }).join('');
  }
  html += '<div class="section' + (upcoming.length > 0 ? ' spent' : '') + '"><span>Spent</span></div>';
  html += spent.length > 0
    ? spent.map(function (e) { return expenseRowHtml(e, 'spent', false); }).join('')
    : '<p class="empty-note">Nothing yet</p>';
  el('list-items').innerHTML = html;

  // "Total spent" counts only the Spent rows, not Coming up.
  el('list-total-label').textContent = 'Total spent';
  el('list-total-amount').textContent = formatMoney(sumAmounts(spent));
  el('list-total').hidden = false;
}


// ----- Income list (opened from the Dashboard's cash flow box) -----

/**
 * One income row: the description (or the source, if there's none), with
 * the date under it ("Dec 15 · Paycheck"; just "Dec 15" when the source is
 * already the name), and the amount on the right.
 * It's a button: tapping it opens Edit income (app.js finds the income by
 * its data-id; data-kind tells it apart from an expense).
 */
function incomeRowHtml(item) {
  const description = String(item.description || '').trim();
  const name = description || item.source;
  const meta = shortDate(item.date) + (description ? ' · ' + item.source : '');
  return '<button type="button" class="exp tap" data-id="' + escapeHtml(item.id) + '" data-kind="income">' +
    '<span class="exp-text">' +
      '<span class="exp-name">' + escapeHtml(name) + '</span>' +
      '<span class="exp-date">' + escapeHtml(meta) + '</span>' +
    '</span>' +
    '<span class="exp-amt">' + formatMoney(item.amount) + '</span>' +
    '</button>';
}

/**
 * The summary: "Income", the month's total, and under it "On track for 9%"
 * (the current month) or "Saved $900 · 28%" (other months), worked out by
 * incomeNumbers (dashboard.js). No ring: income has no budget.
 */
function incomeSummaryHtml(n) {
  let under = '';
  if (n.count > 0) {
    under = n.projection
      ? 'On track for ' + pctText(n.projection.rate)
      : 'Saved ' + formatWholeMoney(n.saved) + ' · ' + pctText(n.rate);
  }
  return '<div>' +
      '<div class="s-title">Income</div>' +
      '<div class="s-left">' + formatWholeMoney(n.total) + '</div>' +
      '<div class="s-used">' + under + '</div>' +
    '</div>';
}

/**
 * Draws the income list for the shown month: the summary, "Received"
 * (newest first; "Nothing yet" when empty) and "Total income" pinned at the
 * bottom. Income still on this phone shows too. data is the shown month's
 * answer from the Sheet, or null while it's loading.
 */
function renderIncomeList(data, pending) {
  el('list-summary').className = 'summary'; // inset 56 pt, as before
  el('list-total-label').textContent = 'Total income';
  if (!data) {
    el('list-summary').innerHTML = '';
    el('list-items').innerHTML = '';
    el('list-total').hidden = true;
    return;
  }

  const list = incomeForMonth(data, pending);
  const n = incomeNumbers(data, pending, expensesForMonth(data, pending));
  el('list-summary').innerHTML = incomeSummaryHtml(n);

  let html = '<div class="section"><span>Received</span></div>';
  html += list.length > 0
    ? list.map(incomeRowHtml).join('')
    : '<p class="empty-note">Nothing yet</p>';
  el('list-items').innerHTML = html;

  el('list-total-amount').textContent = formatMoney(n.total);
  el('list-total').hidden = false;
}
