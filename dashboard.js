// The Dashboard (screen 1): total spend, one card per group, then Rent and
// Travel as one-line facts.
//
// The numbers come from the Sheet (app.js loads them), plus any expenses still
// waiting in the outbox, so a new expense counts the moment you tap Save.
//
// The rules (CLAUDE.md and the design rules at the bottom of design-mockup.html):
// - Spent: expenses dated this month. Upcoming: recurring bills due later this
//   month that haven't been added yet (the Sheet works these out).
// - Used = Spent + Upcoming. Left = Budget - Used. % used counts both.
// - Green under 90% used, amber from 90% to 100%, red when over budget.
// - Dark shade = spent, light shade = upcoming.
// - The total and the cards cover every group except Rent and Travel
//   (today: Food, Needs, Wants). Rent and Travel are one-line facts.
// - Travel compares the whole year's travel with that year's budget, and is
//   hidden in a year with no travel budget (missing or $0).

const RENT_GROUP = 'Rent';
const TRAVEL_GROUP = 'Travel';
const RING_LENGTH = 333; // the ring's circumference: 2 x pi x 53

function groupOfCategory(category) {
  return String(category.group).trim();
}

function isYearly(category) {
  return String(category.per).trim().toLowerCase() === 'year';
}

function sumAmounts(list) {
  return list.reduce(function (sum, item) { return sum + item.amount; }, 0);
}

// The names of the categories in a group (monthly budgets only), in the
// order they're in the Budgets tab.
function monthlyCategoriesIn(categories, group) {
  return categories
    .filter(function (c) { return groupOfCategory(c) === group && !isYearly(c); })
    .map(function (c) { return c.name; });
}

// Expenses saved on this phone that the Sheet's answer doesn't have yet.
function notInSheetYet(data, pending) {
  const inSheet = {};
  data.expenses.forEach(function (e) { inSheet[e.id] = true; });
  return pending.filter(function (p) { return !inSheet[p.id]; });
}

/**
 * Every expense dated in the answer's month: the Sheet's, plus the ones
 * still on this phone. Newest first; on the same day, the one added last
 * comes first.
 */
function expensesForMonth(data, pending) {
  const extra = notInSheetYet(data, pending).filter(function (p) {
    return p.date.slice(0, 7) === data.month;
  });
  // The Sheet's list is newest date first, and in row order within a day,
  // so a later position means added later. Phone-only ones come after those.
  const ranked = data.expenses.concat(extra).map(function (e, i) { return { expense: e, rank: i }; });
  ranked.sort(function (a, b) {
    if (a.expense.date !== b.expense.date) return a.expense.date < b.expense.date ? 1 : -1;
    return b.rank - a.rank;
  });
  return ranked.map(function (r) { return r.expense; });
}


// ----- The numbers -----

/**
 * Works out every number on the Dashboard.
 * data: the Sheet's answer for one month (see readMonth in Code.gs).
 * pending: expenses saved on this phone that may not be in that answer yet
 *   (each with its id). Ones the answer already has are skipped.
 */
function dashboardNumbers(data, pending) {
  const extra = notInSheetYet(data, pending);
  const monthExpenses = expensesForMonth(data, pending);

  function categoriesIn(group) {
    return monthlyCategoriesIn(data.categories, group);
  }
  function totalsFor(group) {
    const names = categoriesIn(group);
    const inGroup = function (item) { return names.indexOf(item.category) !== -1; };
    return {
      name: group,
      budget: data.categories
        .filter(function (c) { return names.indexOf(c.name) !== -1; })
        .reduce(function (sum, c) { return sum + c.budget; }, 0),
      spentList: monthExpenses.filter(inGroup),
      upcomingList: data.upcoming.filter(inGroup)
    };
  }

  // One card per group, in the order the groups first appear in the Budgets tab.
  const groups = [];
  data.categories.forEach(function (c) {
    const g = groupOfCategory(c);
    if (g !== RENT_GROUP && g !== TRAVEL_GROUP && groups.indexOf(g) === -1) groups.push(g);
  });
  const cards = groups.map(function (g) {
    const t = totalsFor(g);
    return { name: g, budget: t.budget, spent: sumAmounts(t.spentList), upcoming: sumAmounts(t.upcomingList) };
  });

  const total = {
    budget: sumAmounts(cards.map(function (c) { return { amount: c.budget }; })),
    spent: sumAmounts(cards.map(function (c) { return { amount: c.spent }; })),
    upcoming: sumAmounts(cards.map(function (c) { return { amount: c.upcoming }; }))
  };

  // Travel: the Sheet's total for the year, plus anything still on the phone.
  const travelNames = data.categories
    .filter(function (c) { return groupOfCategory(c) === TRAVEL_GROUP; })
    .map(function (c) { return c.name; });
  const travelExtra = extra.filter(function (p) {
    return p.date.slice(0, 4) === String(data.travel.year) && travelNames.indexOf(p.category) !== -1;
  });

  return {
    month: data.month,
    total: total,
    cards: cards,
    rent: categoriesIn(RENT_GROUP).length > 0 ? totalsFor(RENT_GROUP) : null,
    travel: {
      year: data.travel.year,
      budget: data.travel.budget,
      spent: data.travel.spent + sumAmounts(travelExtra)
    }
  };
}

/**
 * Turns budget, spent and upcoming into what a card or the summary shows.
 * Amounts are rounded to whole dollars first, so "left" and "used" always
 * add up to the budget.
 */
function usage(budget, spent, upcoming) {
  const budgetR = Math.round(budget);
  const usedR = Math.round(spent + upcoming);
  const ratio = budget > 0 ? (spent + upcoming) / budget : (spent + upcoming > 0 ? 2 : 0);
  const share = function (x) { return budget > 0 ? Math.min(Math.max(x / budget, 0), 1) : (x > 0 ? 1 : 0); };
  return {
    left: budgetR - usedR,                 // negative = over budget
    used: usedR,
    budget: budgetR,
    pct: Math.round(ratio * 100),
    color: ratio > 1 ? 'red' : ratio >= 0.9 ? 'amber' : 'green',
    spentShare: share(spent),              // 0 to 1: the dark part
    usedShare: share(spent + upcoming)     // 0 to 1: dark + light parts
  };
}

// The dark shade (spent) and light shade (upcoming) for each color.
// The design only has a light green; amber and red use their own color, see-through.
const SHADES = {
  green: { dark: 'var(--green)', light: 'var(--green-light)', lightOpacity: 1 },
  amber: { dark: 'var(--amber)', light: 'var(--amber)', lightOpacity: 0.45 },
  red: { dark: 'var(--red)', light: 'var(--red)', lightOpacity: 0.45 }
};


// ----- Drawing -----

function leftHtml(u) {
  return u.left >= 0
    ? formatWholeMoney(u.left) + ' left'
    : formatWholeMoney(-u.left) + ' over';
}

function usedText(u) {
  return 'Used ' + formatWholeMoney(u.used) + ' of ' + formatWholeMoney(u.budget);
}

function ringSvg(u) {
  const shades = SHADES[u.color];
  const light = u.usedShare * RING_LENGTH;
  const dark = u.spentShare * RING_LENGTH;
  function arc(length, stroke, opacity) {
    return '<circle class="arc" cx="60" cy="60" r="53" stroke="' + stroke + '" stroke-opacity="' + opacity +
      '" stroke-dasharray="' + length.toFixed(1) + ' ' + (RING_LENGTH - length).toFixed(1) +
      '" transform="rotate(-90 60 60)"/>';
  }
  return '<svg class="ring" viewBox="0 0 120 120" role="img" aria-label="' + u.pct + ' percent used">' +
    '<circle class="track" cx="60" cy="60" r="53"/>' +
    (light > dark ? arc(light, shades.light, shades.lightOpacity) : '') +   // used (light), underneath
    (dark > 0 ? arc(dark, shades.dark, 1) : '') +                         // spent (dark), on top
    '<text class="pct" x="60" y="68" text-anchor="middle">' + u.pct + '%</text>' +
    '</svg>';
}

function barHtml(u) {
  const shades = SHADES[u.color];
  const dark = u.spentShare * 100;
  const light = (u.usedShare - u.spentShare) * 100;
  return '<div class="bar">' +
    '<div style="width:' + dark.toFixed(1) + '%;background:' + shades.dark + '"></div>' +
    '<div style="width:' + light.toFixed(1) + '%;background:' + shades.light + ';opacity:' + shades.lightOpacity + '"></div>' +
    '</div>';
}

/**
 * One card: name, "$X left", the bar and "Used $X of $Y". It's a button you
 * can tap; dataName is what the tap opens, like 'data-group' or 'data-category'.
 */
function cardHtml(card, dataName) {
  const u = usage(card.budget, card.spent, card.upcoming);
  return '<button type="button" class="card tap" ' + dataName + '="' + escapeHtml(card.name) + '">' +
    '<div class="card-top"><span class="card-name">' + escapeHtml(card.name) + '</span>' +
    '<span' + (u.left < 0 ? ' class="over"' : '') + '>' + leftHtml(u) + '</span></div>' +
    barHtml(u) +
    '<div class="card-used">' + usedText(u) + '</div>' +
    '</button>';
}

// The summary at the top of a page: title, "$X left", "Used $X of $Y", ring.
function summaryHtml(title, budget, spent, upcoming) {
  const u = usage(budget, spent, upcoming);
  return '<div>' +
      '<div class="s-title">' + escapeHtml(title) + '</div>' +
      '<div class="s-left' + (u.left < 0 ? ' over' : '') + '">' + leftHtml(u) + '</div>' +
      '<div class="s-used">' + usedText(u) + '</div>' +
    '</div>' +
    ringSvg(u);
}

// "$1,800 · autopaid Dec 1", "$1,800 · due Jan 1" or "Nothing logged".
function rentText(rent) {
  if (rent.spentList.length > 0) {
    const latest = rent.spentList.reduce(function (a, b) { return a.date > b.date ? a : b; });
    const auto = rent.spentList.every(function (e) { return e.tag === 'Recurring'; });
    return formatWholeMoney(sumAmounts(rent.spentList)) + ' · ' + (auto ? 'autopaid ' : 'paid ') + shortDate(latest.date);
  }
  if (rent.upcomingList.length > 0) {
    return formatWholeMoney(sumAmounts(rent.upcomingList)) + ' · due ' + shortDate(rent.upcomingList[0].date);
  }
  return 'Nothing logged';
}

/**
 * Draws the Dashboard. data is the shown month's answer from the Sheet, or
 * null while it's loading. (app.js draws the month name in the header.)
 */
function renderDashboard(data, pending) {
  if (!data) {
    el('dash-summary').innerHTML = '';
    el('dash-cards').innerHTML = '';
    el('dash-facts').innerHTML = '';
    return;
  }

  const n = dashboardNumbers(data, pending);

  el('dash-summary').innerHTML = summaryHtml('Total spend', n.total.budget, n.total.spent, n.total.upcoming);

  // Tapping a card opens that group (app.js).
  el('dash-cards').innerHTML = n.cards.map(function (card) { return cardHtml(card, 'data-group'); }).join('');

  let facts = '';
  if (n.rent) {
    facts += '<div class="fact"><span>' + escapeHtml(RENT_GROUP) + '</span><span>' + rentText(n.rent) + '</span></div>';
  }
  // Hidden when the year has no travel budget (missing or $0).
  if (n.travel.budget > 0) {
    const over = n.travel.spent > n.travel.budget;
    facts += '<div class="fact"><span>Travel ' + n.travel.year + '</span>' +
      '<span' + (over ? ' class="over"' : '') + '>' + formatWholeMoney(n.travel.spent) + ' of ' +
      formatWholeMoney(n.travel.budget) + '</span></div>';
  }
  el('dash-facts').innerHTML = facts;
}
