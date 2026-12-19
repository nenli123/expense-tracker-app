// The Category page (screen 2): one group, like Food. The group's summary
// and ring, one card per category, then "Recent in Food".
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

// One "Recent" row: "Taco place · Eating out · Dec 11" and the amount.
// With no description, the category is the name: "Groceries · Dec 11".
// The row stays on one line: a long name is cut off with "…" (style.css).
function recentHtml(expense) {
  const description = String(expense.description || '').trim();
  const name = description || expense.category;
  const meta = '· ' + (description ? expense.category + ' · ' : '') + shortDate(expense.date);
  return '<button type="button" class="recent tap' + (expense.amount < 0 ? ' refund' : '') +
    '" data-category="' + escapeHtml(expense.category) + '">' +
    '<span class="recent-name"><span class="recent-desc">' + escapeHtml(name) + '</span>' +
    '<span class="meta">' + escapeHtml(meta) + '</span></span>' +
    '<span class="recent-amt">' + formatMoney(expense.amount) + '</span>' +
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
    ? recent.map(recentHtml).join('')
    : '<p class="empty-note">Nothing yet</p>';
}
