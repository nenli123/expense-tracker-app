// The Dashboard (screen 1): total spend, one card per group, then Rent,
// Travel and Income as one-line facts, and on the current month the
// "At a glance" boxes.
//
// The numbers come from the Sheet (app.js loads them), with anything still
// waiting in the outbox put in, so a new expense or a change counts the
// moment you tap Save.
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

/**
 * What the changes on this phone do, put together.
 * pending: the changes the Sheet's answer may not have yet, in the order
 *   they were made (app.js, changesOnPhone). Each is { type: 'add', 'edit'
 *   or 'delete', id (the expense's ID), expense (its values now), before (an
 *   edit or delete: its values when you opened it) }.
 * kind: 'expense' (the default) or 'income': only changes of that kind count.
 * Returns { latest, before }, both by expense ID:
 * - latest: each expense as it is now on this phone (null if deleted)
 * - before: for an edited or deleted expense the Sheet already had, how it
 *   was before the first of these changes
 */
function pendingChanges(pending, kind) {
  // Only changes of one kind: expenses (the default) or income. Changes from
  // before income existed have no kind: they're expenses.
  const wanted = kind === 'income' ? 'income' : 'expense';
  const latest = {};
  const before = {};
  pending.forEach(function (p) {
    if ((p.kind === 'income' ? 'income' : 'expense') !== wanted) return;
    if (p.type !== 'add' && !(p.id in latest)) before[p.id] = p.before;
    latest[p.id] = p.type === 'delete' ? null : Object.assign({}, p.expense, { id: p.id });
  });
  return { latest: latest, before: before };
}

/**
 * Every expense dated in the answer's month: the Sheet's, with the changes
 * on this phone put in. An edited expense takes the place of the Sheet's
 * version (or leaves this month, if its date moved); a deleted one is left
 * out; a new one is added.
 * Newest first; on the same day, the one added last comes first.
 */
function expensesForMonth(data, pending) {
  return mergeForMonth(data.expenses, data.month, pendingChanges(pending).latest);
}

/**
 * The same for income: the month's income from the Sheet, with the income
 * saved or changed on this phone put in. (A month kept on the phone from
 * before income existed has no income list: it counts as none.)
 */
function incomeForMonth(data, pending) {
  return mergeForMonth(data.income || [], data.month, pendingChanges(pending, 'income').latest);
}

/**
 * The work of expensesForMonth and incomeForMonth: the Sheet's list for the
 * month ('2026-12') with the phone's latest versions (by ID; null = deleted)
 * put in, newest first.
 */
function mergeForMonth(sheetList, month, latest) {
  const inMonth = function (e) { return !!e && e.date.slice(0, 7) === month; };
  const list = [];
  const done = {};
  sheetList.forEach(function (e) {
    if (!(e.id in latest)) {
      list.push(e);
      return;
    }
    done[e.id] = true;
    if (inMonth(latest[e.id])) list.push(latest[e.id]); // keeps its place
  });
  Object.keys(latest).forEach(function (id) {
    if (!done[id] && inMonth(latest[id])) list.push(latest[id]);
  });
  // The Sheet's list is newest date first, and in row order within a day,
  // so a later position means added later. Phone-only ones come after those.
  const ranked = list.map(function (e, i) { return { expense: e, rank: i }; });
  ranked.sort(function (a, b) {
    if (a.expense.date !== b.expense.date) return a.expense.date < b.expense.date ? 1 : -1;
    return b.rank - a.rank;
  });
  return ranked.map(function (r) { return r.expense; });
}

/**
 * The year's travel spending: the Sheet's total, with the changes on this
 * phone put in. For each changed expense, take away the version the Sheet
 * counted (if it was travel that year), then add the version now (none if
 * it was deleted).
 */
function travelSpentWith(data, pending) {
  const travelNames = data.categories
    .filter(function (c) { return groupOfCategory(c) === TRAVEL_GROUP; })
    .map(function (c) { return c.name; });
  const year = String(data.travel.year);
  const counts = function (e) {
    return !!e && e.date.slice(0, 4) === year && travelNames.indexOf(e.category) !== -1;
  };
  const changes = pendingChanges(pending);
  const inSheet = {};
  data.expenses.forEach(function (e) { inSheet[e.id] = e; });

  let spent = data.travel.spent;
  Object.keys(changes.latest).forEach(function (id) {
    // The Sheet's version: from this month's list if it's there (that's
    // exactly what was counted), otherwise as it was before the edit.
    const counted = inSheet[id] || changes.before[id];
    if (counts(counted)) spent -= counted.amount;
    if (counts(changes.latest[id])) spent += changes.latest[id].amount;
  });
  return spent;
}


// ----- The numbers -----

/**
 * Works out every number on the Dashboard.
 * data: the Sheet's answer for one month (see readMonth in Code.gs).
 * pending: changes saved on this phone that may not be in that answer yet
 *   (see pendingChanges).
 */
function dashboardNumbers(data, pending) {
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

  return {
    month: data.month,
    total: total,
    cards: cards,
    // Every category the total counts (Food, Needs and Wants), for "At a glance".
    totalCategories: [].concat.apply([], groups.map(categoriesIn)),
    rent: categoriesIn(RENT_GROUP).length > 0 ? totalsFor(RENT_GROUP) : null,
    travel: {
      year: data.travel.year,
      budget: data.travel.budget,
      // The Sheet's total for the year, with the changes on this phone.
      spent: travelSpentWith(data, pending)
    },
    income: incomeNumbers(data, pending, monthExpenses)
  };
}

/**
 * The month's income and how much of it was saved, the same way as the
 * Cash flow section on the Sheet's Dashboard tab:
 *   Saved = Income - All spending, Savings rate = Saved / Income (0 if no income)
 * where Income is everything on the Income tab dated in the month, and All
 * spending is every expense dated in the month, in every category (Rent and
 * Travel too; upcoming bills don't count). Changes on this phone count too.
 * Returns { count, total, spending, saved, rate, projection } (rate: 0.22 = 22%).
 *
 * For the current month (by the phone's date), projection is how the month
 * is on track to end (see projectSpending), and the line says "on track for
 * N%" instead. Past and future months: projection is null, and the line says
 * "saved N%" from the real numbers, matching the Sheet's Cash flow.
 * today: 'yyyy-MM-dd' (the phone's date; a test can pass another).
 */
function incomeNumbers(data, pending, monthExpenses, today) {
  today = today || todayText();
  const list = incomeForMonth(data, pending);
  const total = sumAmounts(list);
  const spending = sumAmounts(monthExpenses);
  const saved = total - spending;
  let projection = null;
  if (data.month === today.slice(0, 7)) {
    projection = projectSpending(data, monthExpenses, today);
    projection.rate = total === 0 ? 0 : (total - projection.total) / total;
  }
  return {
    count: list.length,
    total: total,
    spending: spending,
    saved: saved,
    rate: total === 0 ? 0 : saved / total,
    projection: projection
  };
}

/**
 * How much the current month is on track to spend. Each expense this month
 * (the phone's changes included) goes in one of three piles:
 *   1. bills charged: tagged "Recurring" (every bill the 5am job adds), as they are
 *   3. travel: a Travel category, as it is
 *   4. everyday: everything else
 * plus 2. bills to come: the recurring bills still due this month that the
 * 5am job hasn't added yet (data.upcoming; the same bills as the Recurring
 * tab's Next date in this month, so each bill counts once: as "to come"
 * until the job adds it, then as "charged").
 * Only everyday spending is stretched to the whole month:
 *   5. everyday projected = everyday / days passed (counting today) x days in the month
 * Projected spending = 1 + 2 + 3 + 5.
 */
function projectSpending(data, monthExpenses, today, onlyCategories) {
  // onlyCategories (optional): count only these categories, like the "At a
  // glance" Projected spending box, which counts Food, Needs and Wants only.
  const counts = function (item) { return !onlyCategories || onlyCategories.indexOf(item.category) !== -1; };
  const travelNames = data.categories
    .filter(function (c) { return groupOfCategory(c) === TRAVEL_GROUP; })
    .map(function (c) { return c.name; });
  let billsCharged = 0;
  let travel = 0;
  let everyday = 0;
  monthExpenses.filter(counts).forEach(function (e) {
    if (String(e.tag || '').trim() === 'Recurring') billsCharged += e.amount;
    else if (travelNames.indexOf(e.category) !== -1) travel += e.amount;
    else everyday += e.amount;
  });
  const billsToCome = sumAmounts(data.upcoming.filter(counts));
  const parts = today.split('-').map(Number);
  const daysPassed = parts[2];
  const daysInMonth = new Date(parts[0], parts[1], 0).getDate(); // day 0 = last day of the month before
  const everydayProjected = everyday / daysPassed * daysInMonth;
  return {
    billsCharged: billsCharged,
    billsToCome: billsToCome,
    travel: travel,
    everyday: everyday,
    everydayProjected: everydayProjected,
    total: billsCharged + billsToCome + travel + everydayProjected
  };
}

// "$3,200 · saved 22%" for a past or future month; for the current month
// "$3,200 · on track for 9%". Negative: "saved −15%", "on track for −15%".
function incomeText(income) {
  return formatWholeMoney(income.total) + ' · ' + (income.projection ? 'on track for ' : 'saved ') +
    pctText(income.projection ? income.projection.rate : income.rate);
}


// ----- At a glance (current month only) -----
// Four small boxes under the cards, 2 x 2. Each is { label, value, signal,
// tone } where value is a number of dollars (or null for "N/A"), signal is
// the text on the right ("+$72", "82%"; '' for none) and tone its colour:
// 'good' (green), 'warn' (orange) or 'bad' (red).
// Step 1: Projected spending and Travel left. The other two show N/A for now.

const GLANCE_MIN_DAYS = 6; // Projected spending shows N/A on days 1 to 5: the pace is too jumpy then
const TRAVEL_LOW_SHARE = 0.2; // Travel left goes orange under 20% of the budget left

/**
 * The four boxes. n: dashboardNumbers for the current month. nextYear (or
 * null): another month's answer in next year with its phone changes, as
 * { data, pending }, used for Travel when this year has no travel budget.
 */
function glanceBoxes(data, n, monthExpenses, nextYear, today) {
  today = today || todayText();
  const lastMonth = monthName(shiftMonth(data.month, -1));
  return [
    { label: lastMonth + ' spending', value: null },
    projectedBox(data, n, monthExpenses, today),
    { label: lastMonth + ' cash flow', value: null },
    travelBox(n.travel, nextYear)
  ];
}

/**
 * "Projected spending": Food, Needs and Wants (the headline's total) at the
 * current pace, worked out like the Income line's "on track for" (see
 * projectSpending): bills charged + bills to come + everyday spending ÷ days
 * passed × days in the month. Signal: projected − budget, "+$72" orange
 * (over) or "−$130" green (under). N/A on days 1 to 5.
 */
function projectedBox(data, n, monthExpenses, today) {
  const box = { label: 'Projected spending', value: null };
  if (Number(today.slice(8, 10)) < GLANCE_MIN_DAYS) return box;
  // Whole dollars first, so the number and the signal always add up to the budget.
  const projected = Math.round(projectSpending(data, monthExpenses, today, n.totalCategories).total);
  const diff = projected - Math.round(n.total.budget);
  box.value = projected;
  box.signal = diff > 0 ? '+' + formatWholeMoney(diff) : formatWholeMoney(diff); // −$130 has its minus already
  box.tone = diff > 0 ? 'warn' : 'good';
  return box;
}

/**
 * "Travel left · 2027": this year's travel budget − travel spent this year
 * (every travel expense dated in the year, the phone's changes included).
 * If this year has no travel budget, next year's (so in December 2026 it
 * shows 2027). Signal: the % of the budget left: green, orange under 20%,
 * red when over budget. N/A if neither year has a budget.
 */
function travelBox(travel, nextYear) {
  if (!(travel.budget > 0) && nextYear && nextYear.data.travel && nextYear.data.travel.budget > 0) {
    travel = {
      year: nextYear.data.travel.year,
      budget: nextYear.data.travel.budget,
      spent: travelSpentWith(nextYear.data, nextYear.pending)
    };
  }
  const box = { label: 'Travel left · ' + travel.year, value: null };
  if (!(travel.budget > 0)) return box;
  const left = Math.round(travel.budget) - Math.round(travel.spent);
  const share = left / Math.round(travel.budget);
  box.value = left;
  box.signal = pctText(share);
  box.tone = left < 0 ? 'bad' : share < TRAVEL_LOW_SHARE ? 'warn' : 'good';
  return box;
}

function glanceHtml(boxes) {
  return '<div class="glance-label">At a glance</div><div class="glance">' +
    boxes.map(function (b) {
      const value = b.value == null
        ? '<span class="glance-value na">N/A</span>'
        : '<span class="glance-value">' + formatWholeMoney(b.value) + '</span>' +
          (b.signal ? '<span class="glance-signal ' + b.tone + '">' + b.signal + '</span>' : '');
      return '<div class="glance-box"><div class="glance-name">' + escapeHtml(b.label) + '</div>' +
        '<div class="glance-row">' + value + '</div></div>';
    }).join('') +
    '</div>';
}

// 0.22 -> "22%", -0.15 -> "−15%" (a whole number, with a real minus sign).
function pctText(rate) {
  const pct = Math.round(rate * 100);
  return (pct < 0 ? '−' + (-pct) : pct) + '%';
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

// "$420 / $700": what's used (spent + upcoming) over the budget, the budget
// part in the lighter grey with the slash raised (style.css: .s-budget, .slash).
function usedOfBudgetHtml(u) {
  return formatWholeMoney(u.used) +
    '<span class="s-budget"> <span class="slash">/</span> ' + formatWholeMoney(u.budget) + '</span>';
}

// "$280 remaining", or "$120 over" when over budget (shown in red).
function remainingText(u) {
  return u.left >= 0 ? formatWholeMoney(u.left) + ' remaining' : formatWholeMoney(-u.left) + ' over';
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
 * One card (Dashboard and Category page): the name, "$420 / $700" on the
 * right, the bar, and "$280 remaining" under it ("$120 over" in red when over
 * budget, with a red bar; the right side stays normal). It's a button you can
 * tap; dataName is what the tap opens, like 'data-group' or 'data-category'.
 */
function cardHtml(card, dataName) {
  const u = usage(card.budget, card.spent, card.upcoming);
  return '<button type="button" class="card tap" ' + dataName + '="' + escapeHtml(card.name) + '">' +
    '<div class="card-top"><span class="card-name">' + escapeHtml(card.name) + '</span>' +
      '<span class="card-amt">' + usedOfBudgetHtml(u) + '</span></div>' +
    barHtml(u) +
    '<div class="card-used' + (u.left < 0 ? ' over' : '') + '">' + remainingText(u) + '</div>' +
    '</button>';
}

/**
 * The headline at the top of a page (Dashboard, Category page, Expense list):
 * the title ("Total spent", "Food", "Fun"), "$1,240 / $1,950", "$710
 * remaining" (or "$120 over" in red), and the ring. The numbers are whole
 * dollars that add up to the budget and match the ring's percentage.
 */
function summaryHtml(title, budget, spent, upcoming) {
  const u = usage(budget, spent, upcoming);
  return '<div>' +
      '<div class="s-title">' + escapeHtml(title) + '</div>' +
      '<div class="s-left">' + usedOfBudgetHtml(u) + '</div>' +
      '<div class="s-used' + (u.left < 0 ? ' over' : '') + '">' + remainingText(u) + '</div>' +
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
 * nextYear (or null): a month of next year that's on the phone, as { data,
 * pending }, for the Travel box when this year has no travel budget.
 */
function renderDashboard(data, pending, nextYear) {
  if (!data) {
    el('dash-summary').innerHTML = '';
    el('dash-cards').innerHTML = '';
    el('dash-facts').innerHTML = '';
    el('dash-glance').innerHTML = '';
    return;
  }

  const n = dashboardNumbers(data, pending);
  // "At a glance" only on the current month (by the phone's date).
  const glance = data.month === currentMonth();

  el('dash-summary').innerHTML = summaryHtml('Total spent', n.total.budget, n.total.spent, n.total.upcoming);

  // Tapping a card opens that group (app.js).
  el('dash-cards').innerHTML = n.cards.map(function (card) { return cardHtml(card, 'data-group'); }).join('');

  let facts = '';
  if (n.rent) {
    facts += '<div class="fact"><span>' + escapeHtml(RENT_GROUP) + '</span><span>' + rentText(n.rent) + '</span></div>';
  }
  // Hidden when the year has no travel budget (missing or $0), and on the
  // current month, where the "Travel left" box takes its place.
  if (n.travel.budget > 0 && !glance) {
    const over = n.travel.spent > n.travel.budget;
    facts += '<div class="fact"><span>Travel ' + n.travel.year + '</span>' +
      '<span' + (over ? ' class="over"' : '') + '>' + formatWholeMoney(n.travel.spent) + ' of ' +
      formatWholeMoney(n.travel.budget) + '</span></div>';
  }
  // Income, under Rent and Travel. Hidden in a month with no income.
  // Tapping it opens that month's income list (app.js).
  if (n.income.count > 0) {
    facts += '<button type="button" class="fact tap" data-open="income"><span>Income</span><span>' +
      incomeText(n.income) + '</span></button>';
  }
  el('dash-facts').innerHTML = facts;

  el('dash-glance').innerHTML = glance
    ? glanceHtml(glanceBoxes(data, n, expensesForMonth(data, pending), nextYear))
    : '';
}
