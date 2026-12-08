/**
 * Expense tracker backend (Google Apps Script, attached to the Sheet).
 *
 * This file is a copy of what lives in Extensions > Apps Script.
 * Edit it here, then paste it into the Apps Script editor.
 * No secrets go in this file: the GitHub repository will be public.
 */

// ----- Sheet layout (must match CLAUDE.md) -----

const EXPENSES_TAB = 'Expenses';
const INCOME_TAB = 'Income';
const BUDGETS_TAB = 'Budgets';

// Expenses columns (1 = column A)
const EXP_COL = { date: 1, category: 2, description: 3, amount: 4, toPay: 5, tag: 6, id: 7 };
const EXP_NUM_COLS = 7;

// Income ID is in column E
const INCOME_ID_COL = 5;

// Recurring columns. H (Next date) is a formula for me to look at:
// the script reads A to G and only ever writes G (Last added).
const RECURRING_TAB = 'Recurring';
const REC_COL = { description: 1, category: 2, amount: 3, repeats: 4, firstDate: 5, lastDate: 6, lastAdded: 7 };
const REC_NUM_COLS = 7;
const RECURRING_TAG = 'Recurring';


// ----- Web app entry point -----

/**
 * Runs when someone opens the web app URL in a browser.
 * It shares nothing: all data goes through doPost, which checks the passcode.
 */
function doGet() {
  return jsonResponse({ ok: false, error: 'This web app only answers the expense tracker page.' });
}

/**
 * Runs when the app sends a request to the web app URL.
 * The body is JSON text, and every request must include the passcode:
 *   { "passcode": "...", "action": "month" }
 *   { "passcode": "...", "action": "add", "category": "Groceries", "amount": 12.34,
 *     "date": "2026-11-24", "description": "Milk", "tag": "", "toPay": false }
 * The passcode goes in the body, not the URL, so it doesn't end up in logs.
 */
function doPost(e) {
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!passcodeOk(data.passcode)) {
      // badPasscode tells the page to ask for the passcode again.
      return jsonResponse({ ok: false, badPasscode: true, error: 'Wrong passcode.' });
    }
    if (data.action === 'month') {
      return jsonResponse(readMonth());
    }
    if (data.action === 'add') {
      return jsonResponse({ ok: true, expense: addExpense(data) });
    }
    return jsonResponse({ ok: false, error: 'Unknown action: ' + data.action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message || err) });
  }
}


/**
 * True if the passcode matches the one saved in Project Settings > Script
 * Properties (named PASSCODE). It's kept there, not in this file, because this
 * file is public on GitHub. If no passcode is saved, nothing gets in.
 */
function passcodeOk(given) {
  const real = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  if (!real) return false;
  return typeof given === 'string' && given === real;
}


// ----- Writing -----

/**
 * Checks the data, then adds one row to the Expenses tab.
 * Throws an error with a plain message if something is wrong.
 *
 * The lock stops two adds at the same moment from writing to the same row.
 * It's taken here, outside addExpenseLocked, so that addRecurringExpenses can
 * hold the lock for its whole run and still reuse addExpenseLocked.
 */
function addExpense(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return addExpenseLocked(data);
  } finally {
    lock.releaseLock();
  }
}

/**
 * The real work of addExpense. Only call this while holding the script lock.
 */
function addExpenseLocked(data) {
  const tz = Session.getScriptTimeZone();

  // Category must exactly match a name in the Budgets tab.
  const category = String(data.category || '').trim();
  const names = getCategories().map(function (c) { return c.name; });
  if (names.indexOf(category) === -1) {
    throw new Error('Unknown category: "' + category + '". Use one from the Budgets tab.');
  }

  // Amount must be a number and not zero. Negative means a refund.
  const amount = Number(data.amount);
  if (data.amount === '' || data.amount == null || !isFinite(amount) || amount === 0) {
    throw new Error('Amount must be a number other than 0.');
  }
  const roundedAmount = Math.round(amount * 100) / 100; // keep it to cents

  // Date: 'yyyy-MM-dd' text from the app, or today if it's missing.
  const dateText = data.date ? String(data.date) : Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const date = parseDate(dateText);

  const expense = {
    id: Utilities.getUuid(),
    date: Utilities.formatDate(date, tz, 'yyyy-MM-dd'),
    category: category,
    description: String(data.description || '').trim(),
    amount: roundedAmount,
    toPay: data.toPay === true || data.toPay === 'true',
    tag: String(data.tag || '').trim()
  };

  const sheet = getTab(EXPENSES_TAB);
  const row = nextEmptyRow(sheet);
  sheet.getRange(row, EXP_COL.toPay).insertCheckboxes(); // make sure To pay is a checkbox
  sheet.getRange(row, 1, 1, EXP_NUM_COLS).setValues([[
    date,              // A Date (a real date, not text)
    expense.category,  // B Category
    expense.description, // C Description
    expense.amount,    // D Amount (a number)
    expense.toPay,     // E To pay (TRUE/FALSE)
    expense.tag,       // F Tag
    expense.id         // G ID
  ]]);

  return expense;
}

/**
 * Turns '2026-11-24' into a real date at midnight on that day,
 * in the script's time zone (America/Los_Angeles).
 */
function parseDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw new Error('Date must look like 2026-11-24, got "' + text + '".');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  // Catch impossible dates like 2026-02-31.
  if (date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error('Not a real date: "' + text + '".');
  }
  return date;
}

/**
 * Finds the first row after the last row that has a Date, Category,
 * Description or Amount. Unticked checkboxes don't count as data.
 */
function nextEmptyRow(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 2;
  const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].some(function (cell) { return cell !== ''; })) return i + 3;
  }
  return 2;
}


// ----- Reading -----

/**
 * Returns the categories, plus this month's expenses sorted newest first.
 */
function readMonth() {
  const sheet = getTab(EXPENSES_TAB);
  fillMissingIds(sheet, EXP_COL.id);

  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const thisMonth = Utilities.formatDate(now, tz, 'yyyy-MM');

  const expenses = [];
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, EXP_NUM_COLS).getValues();
    rows.forEach(function (row) {
      const date = row[EXP_COL.date - 1];
      // Only real dates count (same rule as the summary tabs).
      if (!(date instanceof Date)) return;
      if (Utilities.formatDate(date, tz, 'yyyy-MM') !== thisMonth) return;

      expenses.push({
        id: row[EXP_COL.id - 1],
        date: Utilities.formatDate(date, tz, 'yyyy-MM-dd'),
        category: row[EXP_COL.category - 1],
        description: row[EXP_COL.description - 1],
        amount: Number(row[EXP_COL.amount - 1]) || 0,
        toPay: row[EXP_COL.toPay - 1] === true,
        tag: row[EXP_COL.tag - 1]
      });
    });
  }

  // Newest first. The dates are 'yyyy-MM-dd' text, so comparing them as text works.
  expenses.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });

  return {
    ok: true,
    month: thisMonth,
    categories: getCategories(),
    expenses: expenses
  };
}

/**
 * Reads the Budgets tab from row 2 down to the first blank row.
 */
function getCategories() {
  const sheet = getTab(BUDGETS_TAB);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  const categories = [];
  for (let i = 0; i < rows.length; i++) {
    const name = String(rows[i][0]).trim();
    if (name === '') break; // stop at the first blank row
    categories.push({
      name: name,
      group: rows[i][1],
      budget: Number(rows[i][2]) || 0,
      per: rows[i][3]
    });
  }
  return categories;
}


// ----- IDs -----

/**
 * Makes sure every data row has its own unique ID:
 * - a row with data but a blank ID gets a new ID
 * - a row whose ID already appears higher up (e.g. a copied-and-pasted row)
 *   gets a new ID, so no two rows share one
 * Rows with nothing in them are skipped.
 */
function fillMissingIds(sheet, idCol) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const numCols = Math.max(idCol, sheet.getLastColumn());
  const rows = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  const seen = {}; // IDs we've already passed, top to bottom

  rows.forEach(function (row, i) {
    const id = String(row[idCol - 1]).trim();
    // An unticked checkbox (false) on its own doesn't count as data.
    const hasData = row.some(function (cell, c) { return c !== idCol - 1 && cell !== '' && cell !== false; });

    if ((id === '' && hasData) || (id !== '' && seen[id])) {
      const newId = Utilities.getUuid();
      sheet.getRange(i + 2, idCol).setValue(newId);
      seen[newId] = true;
    } else if (id !== '') {
      seen[id] = true;
    }
  });
}

/**
 * Runs by itself every time you edit the Sheet by hand (a "simple trigger").
 * It isn't run by the script's own writes, and the web app doesn't need it.
 * If you edited the Expenses or Income tab, it fills in missing or
 * duplicate IDs on that tab.
 */
function onEdit(e) {
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  if (e.range.getLastRow() < 2) return; // only the header row was edited

  if (name === EXPENSES_TAB) {
    fillMissingIds(sheet, EXP_COL.id);
  } else if (name === INCOME_TAB) {
    fillMissingIds(sheet, INCOME_ID_COL);
  }
}


// ----- Recurring bills -----

/**
 * Adds any recurring bills that have come due to the Expenses tab.
 * The daily trigger runs this early every morning. Running it twice is safe:
 * a date that's already been added is never added again.
 */
function addRecurringExpenses() {
  const tz = Session.getScriptTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const earliestAllowed = startOfLastMonth(today);
  const added = [];

  // Hold the lock for the whole run, so a second run (or the web app) waits
  // until this one has finished adding rows and updating Last added.
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getTab(RECURRING_TAB);
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      const rows = sheet.getRange(2, 1, lastRow - 1, REC_NUM_COLS).getValues();
      rows.forEach(function (row, i) {
        if (row.every(function (cell) { return cell === ''; })) return; // blank row
        const rowNumber = i + 2;
        const name = String(row[REC_COL.description - 1]).trim();
        // One broken bill shouldn't stop the others, so catch its errors here.
        try {
          addDueDatesForBill(sheet, rowNumber, row, today, earliestAllowed, tz).forEach(function (e) {
            added.push(e);
          });
        } catch (err) {
          Logger.log('Recurring row ' + rowNumber + ' ("' + name + '") skipped: ' + err.message);
        }
      });
    }
  } finally {
    lock.releaseLock();
  }

  Logger.log('Recurring bills: ' + added.length + ' added. ' +
    added.map(function (e) { return e.date + ' ' + e.description + ' ' + e.amount; }).join('; '));
  return added;
}

/**
 * Adds the due dates for one bill (one Recurring row) and updates its Last added.
 * Returns the expenses it added.
 */
function addDueDatesForBill(sheet, rowNumber, row, today, earliestAllowed, tz) {
  const repeats = String(row[REC_COL.repeats - 1]).trim().toLowerCase();
  let stepMonths;
  if (repeats === 'monthly') stepMonths = 1;
  else if (repeats === 'yearly') stepMonths = 12;
  else throw new Error('Repeats must be Monthly or Yearly, got "' + row[REC_COL.repeats - 1] + '".');

  const first = cellToYmd(row[REC_COL.firstDate - 1], tz, 'First date', false);
  const last = cellToYmd(row[REC_COL.lastDate - 1], tz, 'Last date', true);
  const lastAdded = cellToYmd(row[REC_COL.lastAdded - 1], tz, 'Last added', true);

  const plan = recurringPlan(first, last, lastAdded, stepMonths, today, earliestAllowed);
  plan.skipped.forEach(function (d) {
    Logger.log('Recurring row ' + rowNumber + ': NOT adding ' + d +
      ' because it is before ' + earliestAllowed + '. Check the First date and Last added.');
  });

  const added = [];
  plan.toAdd.forEach(function (due) {
    added.push(addExpenseLocked({
      date: due,
      category: row[REC_COL.category - 1],
      description: row[REC_COL.description - 1],
      amount: row[REC_COL.amount - 1],
      toPay: false,
      tag: RECURRING_TAG
    }));
    // Update Last added after every row, not just at the end. If the run
    // stops halfway, the next run carries on without adding a row twice.
    sheet.getRange(rowNumber, REC_COL.lastAdded).setValue(parseDate(due));
    SpreadsheetApp.flush();
  });
  return added;
}

/**
 * Works out which due dates to add and which to skip. It only does date math and
 * doesn't touch the Sheet, so testRecurringDates can check it with made-up dates.
 * All dates are 'yyyy-MM-dd' text, which sorts and compares correctly as text.
 * last and lastAdded may be null (blank in the Sheet).
 */
function recurringPlan(first, last, lastAdded, stepMonths, today, earliestAllowed) {
  const toAdd = [];
  const skipped = [];
  for (let n = 0; ; n++) {
    const due = addMonths(first, n * stepMonths);
    if (due > today) break;               // not due yet
    if (last && due > last) break;        // the bill has ended
    if (lastAdded && due <= lastAdded) continue; // already added
    if (due < earliestAllowed) {          // too old: log it, don't add it
      skipped.push(due);
      continue;
    }
    toAdd.push(due);
  }
  return { toAdd: toAdd, skipped: skipped };
}

/**
 * Adds months to a 'yyyy-MM-dd' date, like EDATE in Sheets: it keeps the day
 * of the month, or uses the month's last day if the month is shorter.
 * addMonths('2027-01-31', 1) is '2027-02-28'. months can be negative.
 */
function addMonths(ymd, months) {
  const parts = ymd.split('-').map(Number);
  const total = parts[0] * 12 + (parts[1] - 1) + months; // months since year 0
  const year = Math.floor(total / 12);
  const monthIndex = total - year * 12;                   // 0 = January
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate(); // day 0 = last day of the month before
  const day = Math.min(parts[2], daysInMonth);
  return year + '-' + pad2(monthIndex + 1) + '-' + pad2(day);
}

/** '2026-12-04' -> '2026-11-01' (the 1st of the month before). */
function startOfLastMonth(ymd) {
  return addMonths(ymd.slice(0, 8) + '01', -1);
}

/**
 * Turns a date cell into 'yyyy-MM-dd' text. A blank cell gives null if
 * blankOk, otherwise it's an error, and so is text that isn't a real date.
 */
function cellToYmd(cell, tz, label, blankOk) {
  if (cell === '') {
    if (blankOk) return null;
    throw new Error(label + ' is blank.');
  }
  if (!(cell instanceof Date)) throw new Error(label + ' is not a real date: "' + cell + '".');
  return Utilities.formatDate(cell, tz, 'yyyy-MM-dd');
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

/**
 * Run this once by hand to make addRecurringExpenses run every day between
 * 5 and 6 am (the script's time zone). Running it again doesn't make a second
 * trigger: it deletes the old one first.
 */
function createDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'addRecurringExpenses') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('addRecurringExpenses').timeBased().everyDays(1).atHour(5).create();
  Logger.log('Daily trigger created: addRecurringExpenses, 5-6 am ' + Session.getScriptTimeZone());
}


// ----- Small helpers -----

function getTab(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('Tab not found: ' + name);
  return sheet;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


// ----- Tests: pick one in the editor's function menu and click Run -----

function testReadMonth() {
  const result = readMonth();
  Logger.log(JSON.stringify(result, null, 2));
}

// Adds one real row to the Expenses tab. Delete it by hand afterwards.
function testAddExpense() {
  const expense = addExpense({
    category: 'Groceries',
    amount: 12.34,
    description: 'Test expense (delete me)'
  });
  Logger.log(JSON.stringify(expense, null, 2));
}

// Pretends to be the app sending requests to the web app, and logs each reply.
// Uses the real passcode from Script Properties, so it never appears in this file.
// Adds one real row. Delete it by hand afterwards.
function testDoPost() {
  const passcode = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  function send(body) {
    return doPost({ postData: { contents: JSON.stringify(body) } }).getContent();
  }

  Logger.log('1. Wrong passcode (should be ok: false, badPasscode: true):');
  Logger.log(send({ passcode: 'wrong', action: 'month' }));
  Logger.log('2. No passcode (should be ok: false, badPasscode: true):');
  Logger.log(send({ action: 'month' }));
  Logger.log('3. Unknown action (should be ok: false, Unknown action):');
  Logger.log(send({ passcode: passcode, action: 'oops' }));
  Logger.log('4. Read this month (should be ok: true, with categories and expenses):');
  Logger.log(send({ passcode: passcode, action: 'month' }).slice(0, 300) + '...');
  Logger.log('5. Add an expense (should be ok: true):');
  Logger.log(send({ passcode: passcode, action: 'add', category: 'Eating out', amount: 5.5,
    description: 'Test via doPost (delete me)' }));
}

// Tries bad inputs. Each one should be rejected, and nothing is added to the Sheet.
function testAddErrors() {
  const badInputs = [
    { category: 'Pizza', amount: 10 },
    { category: 'Groceries', amount: 0 },
    { category: 'Groceries', amount: 'abc' },
    { category: 'Groceries', amount: 5, date: '2026-02-31' }
  ];
  badInputs.forEach(function (input) {
    try {
      addExpense(input);
      Logger.log('NOT rejected (this is a problem): ' + JSON.stringify(input));
    } catch (err) {
      Logger.log('Rejected, as expected: ' + err.message);
    }
  });
}

// Checks the recurring-bill date math with made-up dates. Doesn't touch the Sheet.
// Every line should start with PASS.
function testRecurringDates() {
  function check(label, actual, expected) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    Logger.log((a === e ? 'PASS ' : 'FAIL ') + label + ': got ' + a + (a === e ? '' : ', expected ' + e));
  }
  // Like EDATE: keep the day, or use the last day of a shorter month.
  check('Jan 31 + 1 month', addMonths('2027-01-31', 1), '2027-02-28');
  check('Jan 31 + 2 months', addMonths('2027-01-31', 2), '2027-03-31');
  check('Jan 31 + 1 month, leap year', addMonths('2028-01-31', 1), '2028-02-29');
  check('Feb 29 + 1 year', addMonths('2028-02-29', 12), '2029-02-28');
  check('Dec 1 + 1 month', addMonths('2026-12-01', 1), '2027-01-01');
  check('Start of last month, in January', startOfLastMonth('2027-01-15'), '2026-12-01');

  // A made-up monthly bill: First Jan 15 2027, Last Jul 15 2027.
  function billOn(today, lastAdded) {
    return recurringPlan('2027-01-15', '2027-07-15', lastAdded, 1, today, startOfLastMonth(today));
  }
  check('Bill on Feb 4 2027', billOn('2027-02-04', '2027-01-15'), { toAdd: [], skipped: [] });
  check('Bill on Feb 15 2027', billOn('2027-02-15', '2027-01-15'), { toAdd: ['2027-02-15'], skipped: [] });
  check('Bill on Apr 20 2027 (Mar missed)', billOn('2027-04-20', '2027-02-15'), { toAdd: ['2027-03-15', '2027-04-15'], skipped: [] });
  check('Bill on Apr 20 2027 (Feb and Mar missed: Feb is too old)', billOn('2027-04-20', '2027-01-15'),
    { toAdd: ['2027-03-15', '2027-04-15'], skipped: ['2027-02-15'] });
  check('Bill on Jul 20 2027 (last one)', billOn('2027-07-20', '2027-06-15'), { toAdd: ['2027-07-15'], skipped: [] });
  check('Bill on Aug 20 2027 (after Last date)', billOn('2027-08-20', '2027-07-15'), { toAdd: [], skipped: [] });

  // A wrong First date years back, with Last added blank: old dates are skipped, not added.
  check('Wrong First date', recurringPlan('2026-08-15', null, null, 1, '2026-12-04', '2026-11-01'),
    { toAdd: ['2026-11-15'], skipped: ['2026-08-15', '2026-09-15', '2026-10-15'] });
  // Yearly bill.
  check('Yearly', recurringPlan('2025-11-20', null, '2025-11-20', 12, '2026-12-04', '2026-11-01'),
    { toAdd: ['2026-11-20'], skipped: [] });
}

// Runs the real recurring job once, the same as the daily trigger does.
// It may add real rows to the Expenses tab. Read the log to see what it did.
function testAddRecurring() {
  const added = addRecurringExpenses();
  Logger.log(JSON.stringify(added, null, 2));
}
