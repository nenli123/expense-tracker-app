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

// Income columns (1 = column A). Source is free text: the app offers
// Paycheck, Bonus, Side income and Other, but the script accepts any.
const INC_COL = { date: 1, source: 2, description: 3, amount: 4, id: 5 };
const INC_NUM_COLS = 5;
const INCOME_ID_COL = INC_COL.id; // E

// Recurring columns. H (Next date) is a formula for me to look at:
// the script reads A to G and only ever writes G (Last added).
const RECURRING_TAB = 'Recurring';
const REC_COL = { description: 1, category: 2, amount: 3, repeats: 4, firstDate: 5, lastDate: 6, lastAdded: 7 };
const REC_NUM_COLS = 7;
const RECURRING_TAG = 'Recurring';

// Travel Budget tab: rows 6 to 15 are A Year | B Fixed budget | C Income logged
// | D Travel budget. The script only reads A and D. D is a formula in the Sheet.
const TRAVEL_BUDGET_TAB = 'Travel Budget';
const TRAVEL_FIRST_ROW = 6;
const TRAVEL_LAST_ROW = 15;
const TRAVEL_YEAR_COL = 1;   // A
const TRAVEL_BUDGET_COL = 4; // D
// Categories whose Group (Budgets column B) is this count as travel.
const TRAVEL_GROUP = 'Travel';

// Deleted tab: a copy of every expense and income deleted from the app, so a
// row can be put back by pasting it. A Deleted on | B to H = Expenses A to G
// | I Kind ("Expense" or "Income"; blank on rows from before = Expense).
// An income copy: B Date | C Source | D Description | E Amount | F, G blank
// | H ID | I Income (to restore: copy B to E into the Income tab's A to D).
// The script creates the tab the first time it's needed. Nothing reads it:
// not the app, not the summary tabs.
const DELETED_TAB = 'Deleted';
const DELETED_HEADER = ['Deleted on', 'Date', 'Category', 'Description', 'Amount', 'To pay', 'Tag', 'ID', 'Kind'];
const DELETED_ID_COL = 1 + EXP_COL.id; // H
const DELETED_KIND_COL = 9;            // I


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
 *   { "passcode": "...", "action": "month", "month": "2026-12" }
 *     ("month" is optional: without it you get this month)
 *   { "passcode": "...", "action": "add", "id": "...", "category": "Groceries", "amount": 12.34,
 *     "date": "2026-11-24", "description": "Milk", "tag": "", "toPay": false }
 *     ("id" is optional: the app makes one so a retry never adds a row twice)
 *   { "passcode": "...", "action": "edit", "id": "...", "category": "Groceries", "amount": 12.34,
 *     "date": "2026-11-24", "description": "Milk", "tag": "", "toPay": false }
 *     (replaces the whole row with that ID; notFound: true if no row has it)
 *   { "passcode": "...", "action": "delete", "id": "..." }
 *     (copies the row to the Deleted tab, then deletes it; alreadyGone: true
 *     if no row has that ID, so a retry after a lost reply is fine)
 *   Income works the same way, on the Income tab:
 *   { "passcode": "...", "action": "addIncome", "id": "...", "source": "Paycheck",
 *     "amount": 1250, "date": "2026-12-20", "description": "December salary" }
 *   { "passcode": "...", "action": "editIncome", "id": "...", ...the same fields }
 *   { "passcode": "...", "action": "deleteIncome", "id": "..." }
 * The passcode goes in the body, not the URL, so it doesn't end up in logs.
 */
function doPost(e) {
  let data = {};
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    // Logged at the start, so even a run that's stopped halfway shows what it
    // was doing (Executions > click the run). Never logs the passcode.
    console.log('doPost start: action=' + data.action + (data.id ? ' id=' + data.id : '') +
      (data.month ? ' month=' + data.month : ''));
    if (!passcodeOk(data.passcode)) {
      // badPasscode tells the page to ask for the passcode again.
      console.warn('doPost: wrong passcode');
      return jsonResponse({ ok: false, badPasscode: true, error: 'Wrong passcode.' });
    }
    if (data.action === 'month') {
      return jsonResponse(readMonth(data.month));
    }
    if (data.action === 'add') {
      const expense = addExpense(data);
      console.log('doPost done: ' + (expense.alreadyAdded ? 'already in the Sheet, nothing added' : 'added') +
        ' id=' + expense.id);
      return jsonResponse({ ok: true, expense: expense });
    }
    if (data.action === 'edit') {
      const expense = editExpense(data);
      console.log('doPost done: edited id=' + expense.id);
      return jsonResponse({ ok: true, expense: expense });
    }
    if (data.action === 'delete') {
      const result = deleteExpense(data);
      console.log('doPost done: ' + (result.alreadyGone ? 'not in the Sheet, nothing deleted' : 'deleted') +
        ' id=' + result.id);
      return jsonResponse(Object.assign({ ok: true }, result));
    }
    if (data.action === 'addIncome') {
      const income = addIncome(data);
      console.log('doPost done: ' + (income.alreadyAdded ? 'already in the Sheet, nothing added' : 'added income') +
        ' id=' + income.id);
      return jsonResponse({ ok: true, income: income });
    }
    if (data.action === 'editIncome') {
      const income = editIncome(data);
      console.log('doPost done: edited income id=' + income.id);
      return jsonResponse({ ok: true, income: income });
    }
    if (data.action === 'deleteIncome') {
      const result = deleteIncome(data);
      console.log('doPost done: ' + (result.alreadyGone ? 'not in the Sheet, nothing deleted' : 'deleted income') +
        ' id=' + result.id);
      return jsonResponse(Object.assign({ ok: true }, result));
    }
    throw userError('Unknown action: ' + data.action);
  } catch (err) {
    console.error('doPost FAILED: action=' + data.action + (data.id ? ' id=' + data.id : '') +
      ': ' + (err && err.message || err) + (err && err.stack ? '\n' + err.stack : ''));
    // retry tells the app whether trying again later might work. A mistake in
    // what was sent (unknown category, bad amount...) won't fix itself; a
    // problem on Google's side (busy, timed out...) usually does.
    // notFound tells the app the expense isn't in the Sheet anymore.
    return jsonResponse({ ok: false, retry: !(err && err.userError), notFound: !!(err && err.notFound),
      error: String(err && err.message || err) });
  }
}

/**
 * An error caused by what was sent (not by Google having a problem), so
 * sending the same thing again won't help.
 */
function userError(message) {
  const err = new Error(message);
  err.userError = true;
  return err;
}

/** The error for an edit whose ID isn't in the tab ('expense' or 'income'). */
function notFoundError(what) {
  const err = userError('This ' + (what || 'expense') + " isn't in the Sheet anymore " +
    '(maybe it was deleted in the browser). Nothing was changed.');
  err.notFound = true;
  return err;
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
 *
 * All-or-nothing, in practice: a failure can never leave a half-written row
 * that a retry can't recognise.
 * 1. The ID goes into the row first, on its own, and is saved right away.
 *    (Saving one cell either happens or doesn't.)
 * 2. Then the rest of the row is written and saved right away (see
 *    writeExpenseRow), inside doPost's try/catch, so a failure is caught
 *    and logged.
 * 3. The row is read back to check every cell landed. If not: an error, and
 *    the app tries again.
 * If anything fails after step 1, the half-written row already carries the
 * ID, so the retry finds it and completes that same row (it never adds a
 * second one).
 */
function addExpenseLocked(data) {
  const tz = Session.getScriptTimeZone();
  const sheet = getTab(EXPENSES_TAB);

  // ID: the app makes one for each expense before sending it. If the app sends
  // the same expense again (a retry after the reply got lost), the ID is already
  // in the Sheet. A complete row with that ID: nothing is added, and that row
  // is sent back. An incomplete one (an earlier try failed halfway): this try
  // completes it. This all happens while holding the lock, so two retries
  // can't both add.
  const id = checkId(data.id, false) || Utilities.getUuid();
  let repairRow = null;
  if (data.id != null && data.id !== '') {
    const found = findRowById(sheet, id);
    if (found && isCompleteRow(found.values)) {
      const existing = rowToExpense(found.values, tz);
      existing.alreadyAdded = true;
      return existing;
    }
    if (found) {
      repairRow = found.row;
      console.warn('Row ' + found.row + ' has ID ' + id + ' but is incomplete (an earlier try failed). Completing it.');
    }
  }

  const checked = checkExpense(data, id, tz);
  const row = repairRow || nextEmptyRow(sheet);

  // Step 1: the ID on its own, saved right away.
  if (!repairRow) {
    sheet.getRange(row, EXP_COL.id).setValue(id);
    SpreadsheetApp.flush();
  }

  // Steps 2 and 3: the rest of the row, then read back.
  writeExpenseRow(sheet, row, checked.date, checked.expense);
  return checked.expense;
}

/**
 * Checks an ID sent by the app. Returns it as text, or null if none was sent
 * (only allowed when required is false). Throws if it looks wrong.
 */
function checkId(value, required) {
  if (value == null || value === '') {
    if (required) throw userError('ID is missing.');
    return null;
  }
  const id = String(value);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    throw userError('ID must be 8 to 64 letters, digits or dashes.');
  }
  return id;
}

/**
 * Checks what the app sent for an expense (used by add and edit, so both
 * follow the same rules). Throws an error with a plain message if something
 * is wrong. Returns { date (a real Date), expense (what the app gets back) }.
 */
function checkExpense(data, id, tz) {
  // Category must exactly match a name in the Budgets tab.
  const category = String(data.category || '').trim();
  const names = getCategories().map(function (c) { return c.name; });
  if (names.indexOf(category) === -1) {
    throw userError('Unknown category: "' + category + '". Use one from the Budgets tab.');
  }

  // Amount must be a number and not zero. Negative means a refund (old rows
  // can have one; the app keeps it negative when they're edited).
  const amount = Number(data.amount);
  if (data.amount === '' || data.amount == null || !isFinite(amount) || amount === 0) {
    throw userError('Amount must be a number other than 0.');
  }

  // Date: 'yyyy-MM-dd' text from the app, or today if it's missing.
  const dateText = data.date ? String(data.date) : Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const date = parseDate(dateText);

  return {
    date: date,
    expense: {
      id: id,
      date: Utilities.formatDate(date, tz, 'yyyy-MM-dd'),
      category: category,
      description: String(data.description || '').trim(),
      amount: roundCents(amount), // keep it to cents
      toPay: data.toPay === true || data.toPay === 'true',
      tag: String(data.tag || '').trim()
    }
  };
}

/**
 * Writes a whole Expenses row (A to G), saves it right away, then reads it
 * back to check every cell landed. Throws if not, so the app tries again.
 * Writing the same row twice gives the same result, so a retry is safe.
 * Then puts the right cell rules on the row.
 *
 * Stray rules: sometimes the Category dropdown turns up on the Description
 * cell (C) of the row being written. It's strict, so it can block the write.
 * Nothing in this script copies rules (testWhereRulesComeFrom looks for which
 * write sets it off), so two guards keep it from blocking a save:
 * 1. Any rule on C, D, F or G is removed BEFORE writing (and logged).
 * 2. C to G are written first, then A and B. If writing B (Category) puts its
 *    dropdown on C, C already holds its text, and a rule added to a cell
 *    that's already filled can't block anything. setRowRules then removes it.
 * The ID-first step (in addExpenseLocked) and the read-back still mean a
 * failure halfway is completed by the retry, never added twice.
 */
function writeExpenseRow(sheet, row, date, expense) {
  clearStrayRules(sheet, row, 'before writing');

  sheet.getRange(row, EXP_COL.description, 1, EXP_NUM_COLS - EXP_COL.description + 1).setValues([[
    expense.description, // C Description
    expense.amount,    // D Amount (a number)
    expense.toPay,     // E To pay (TRUE/FALSE)
    expense.tag,       // F Tag
    expense.id         // G ID
  ]]);
  SpreadsheetApp.flush();
  sheet.getRange(row, EXP_COL.date, 1, 2).setValues([[
    date,              // A Date (a real date, not text)
    expense.category   // B Category
  ]]);
  SpreadsheetApp.flush();

  const written = sheet.getRange(row, 1, 1, EXP_NUM_COLS).getValues()[0];
  if (!isCompleteRow(written) || String(written[EXP_COL.id - 1]) !== expense.id ||
      written[EXP_COL.amount - 1] !== expense.amount ||
      String(written[EXP_COL.description - 1]) !== expense.description) {
    throw new Error('Row ' + row + ' was not saved completely. It will be tried again.');
  }

  // Looks only: the right cell rules on the row. If it fails, the row is
  // still complete, so just log it.
  try {
    setRowRules(sheet, row);
  } catch (err) {
    console.warn('Row ' + row + ' saved, but its cell rules could not be set: ' + err.message);
  }
}


// ----- Editing and deleting -----

/**
 * Replaces the whole Expenses row that has this ID with what the app sent
 * (all 7 columns, in one write). Only that row changes: for a row the 5am
 * job added, the bill on the Recurring tab stays as it is.
 * If no row has the ID (say it was deleted in the browser), nothing is
 * written and the app is told: notFound.
 */
function editExpense(data) {
  const id = checkId(data.id, true);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const tz = Session.getScriptTimeZone();
    const sheet = getTab(EXPENSES_TAB);
    const checked = checkExpense(data, id, tz); // the same checks as adding
    const found = findRowById(sheet, id);
    if (!found) throw notFoundError();
    console.log('Editing row ' + found.row + '. Before: ' + JSON.stringify(rowToExpense(found.values, tz)));
    // Rows can move while you sort in the browser (the lock can't stop that),
    // so check once more that this row still has the ID.
    if (!rowStillHasId(sheet, found.row, id)) {
      throw new Error('Row ' + found.row + ' moved while editing. It will be tried again.');
    }
    writeExpenseRow(sheet, found.row, checked.date, checked.expense);
    return checked.expense;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Deletes the Expenses row that has this ID. First it copies the row to the
 * Deleted tab (with the time), so it can be put back by pasting it.
 * If no row has the ID, there's nothing to do: alreadyGone. That's also what
 * a retry sees if an earlier try deleted the row but the reply got lost.
 * Returns { id, alreadyGone } or { id, deleted: the expense that was deleted }.
 */
function deleteExpense(data) {
  const id = checkId(data.id, true);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const tz = Session.getScriptTimeZone();
    const sheet = getTab(EXPENSES_TAB);
    const found = findRowById(sheet, id);
    if (!found) {
      console.log('Delete: no row has ID ' + id + '. Nothing to do.');
      return { id: id, alreadyGone: true };
    }
    const expense = rowToExpense(found.values, tz);
    console.log('Deleting row ' + found.row + ': ' + JSON.stringify(expense));

    // 1. The copy, saved and checked. If anything after this fails, the retry
    //    sees the copy is already there and doesn't make a second one.
    copyToDeletedTab(found.values, id);

    // 2. Rows can move while you sort in the browser, so check once more that
    //    this row still has the ID. Then delete the whole row.
    if (!rowStillHasId(sheet, found.row, id)) {
      throw new Error('Row ' + found.row + ' moved while deleting. It will be tried again.');
    }
    sheet.deleteRow(found.row);
    SpreadsheetApp.flush();
    return { id: id, deleted: expense };
  } finally {
    lock.releaseLock();
  }
}

// ----- Income (the Income tab) -----
// The same rules as expenses: rows are found by their ID (column E), every
// change holds the script lock, the ID goes into a new row first, and the
// row is written in one go and read back, with stray cell rules removed
// before and after (A has the date rule; B to E have none).

/** Adds one income row. A retry with the same ID adds nothing (alreadyAdded). */
function addIncome(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const tz = Session.getScriptTimeZone();
    const sheet = getTab(INCOME_TAB);
    const id = checkId(data.id, false) || Utilities.getUuid();
    let repairRow = null;
    if (data.id != null && data.id !== '') {
      const found = findRowById(sheet, id, INC_COL.id, INC_NUM_COLS);
      if (found && isCompleteIncomeRow(found.values)) {
        const existing = rowToIncome(found.values, tz);
        existing.alreadyAdded = true;
        return existing;
      }
      if (found) {
        repairRow = found.row;
        console.warn('Income row ' + found.row + ' has ID ' + id + ' but is incomplete (an earlier try failed). Completing it.');
      }
    }

    const checked = checkIncome(data, id, tz);
    const row = repairRow || nextEmptyRow(sheet); // looks at A to D: Date, Source, Description, Amount

    // The ID on its own first, saved right away (see addExpenseLocked).
    if (!repairRow) {
      sheet.getRange(row, INC_COL.id).setValue(id);
      SpreadsheetApp.flush();
    }
    writeIncomeRow(sheet, row, checked.date, checked.income);
    return checked.income;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Replaces the whole income row that has this ID (all 5 columns, in one
 * write). If no row has the ID, nothing is written: notFound.
 */
function editIncome(data) {
  const id = checkId(data.id, true);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const tz = Session.getScriptTimeZone();
    const sheet = getTab(INCOME_TAB);
    const checked = checkIncome(data, id, tz); // the same checks as adding
    const found = findRowById(sheet, id, INC_COL.id, INC_NUM_COLS);
    if (!found) throw notFoundError('income');
    console.log('Editing income row ' + found.row + '. Before: ' + JSON.stringify(rowToIncome(found.values, tz)));
    if (!rowStillHasId(sheet, found.row, id, INC_COL.id)) {
      throw new Error('Income row ' + found.row + ' moved while editing. It will be tried again.');
    }
    writeIncomeRow(sheet, found.row, checked.date, checked.income);
    return checked.income;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Deletes the income row that has this ID. First it copies it to the Deleted
 * tab with Kind "Income" (B Date | C Source | D Description | E Amount |
 * F, G blank | H ID). If no row has the ID: alreadyGone.
 */
function deleteIncome(data) {
  const id = checkId(data.id, true);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const tz = Session.getScriptTimeZone();
    const sheet = getTab(INCOME_TAB);
    const found = findRowById(sheet, id, INC_COL.id, INC_NUM_COLS);
    if (!found) {
      console.log('Delete income: no row has ID ' + id + '. Nothing to do.');
      return { id: id, alreadyGone: true };
    }
    const income = rowToIncome(found.values, tz);
    console.log('Deleting income row ' + found.row + ': ' + JSON.stringify(income));

    const v = found.values;
    copyToDeletedTab([
      v[INC_COL.date - 1], v[INC_COL.source - 1], v[INC_COL.description - 1], v[INC_COL.amount - 1],
      '', '', v[INC_COL.id - 1]
    ], id, 'Income');

    if (!rowStillHasId(sheet, found.row, id, INC_COL.id)) {
      throw new Error('Income row ' + found.row + ' moved while deleting. It will be tried again.');
    }
    sheet.deleteRow(found.row);
    SpreadsheetApp.flush();
    return { id: id, deleted: income };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Checks what the app sent for an income (add and edit). Source: any text
 * (the app offers Paycheck, Bonus, Side income, Other). Amount: a number
 * other than 0. Date: 'yyyy-MM-dd', or today. Returns { date, income }.
 */
function checkIncome(data, id, tz) {
  const source = String(data.source || '').trim();
  if (source === '') throw userError('Pick a source.');
  if (source.length > 60) throw userError('Source is too long (60 characters at most).');

  const amount = Number(data.amount);
  if (data.amount === '' || data.amount == null || !isFinite(amount) || amount === 0) {
    throw userError('Amount must be a number other than 0.');
  }

  const dateText = data.date ? String(data.date) : Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const date = parseDate(dateText);

  return {
    date: date,
    income: {
      id: id,
      date: Utilities.formatDate(date, tz, 'yyyy-MM-dd'),
      source: source,
      description: String(data.description || '').trim(),
      amount: roundCents(amount)
    }
  };
}

/**
 * Writes a whole Income row (A to E) in one go, saves it, and reads it back.
 * Throws if a cell didn't land, so the app tries again (writing the same row
 * twice gives the same result). Stray cell rules on B to E are removed
 * before and after writing.
 */
function writeIncomeRow(sheet, row, date, income) {
  clearStrayRules(sheet, row, 'before writing', INCOME_NO_RULE_COLS);
  sheet.getRange(row, 1, 1, INC_NUM_COLS).setValues([[
    date,               // A Date (a real date)
    income.source,      // B Source
    income.description, // C Description
    income.amount,      // D Amount (a number)
    income.id           // E ID
  ]]);
  SpreadsheetApp.flush();

  const written = sheet.getRange(row, 1, 1, INC_NUM_COLS).getValues()[0];
  if (!isCompleteIncomeRow(written) || String(written[INC_COL.id - 1]) !== income.id ||
      written[INC_COL.amount - 1] !== income.amount ||
      String(written[INC_COL.source - 1]) !== income.source ||
      String(written[INC_COL.description - 1]) !== income.description) {
    throw new Error('Income row ' + row + ' was not saved completely. It will be tried again.');
  }

  // Looks only: if this fails, the row is still complete, so just log it.
  try {
    clearStrayRules(sheet, row, 'after writing', INCOME_NO_RULE_COLS);
  } catch (err) {
    console.warn('Income row ' + row + ' saved, but its cell rules could not be checked: ' + err.message);
  }
}

/** True if an Income row (cells A to E) has a real date, a source, an amount and an ID. */
function isCompleteIncomeRow(values) {
  return values[INC_COL.date - 1] instanceof Date &&
    String(values[INC_COL.source - 1]).trim() !== '' &&
    typeof values[INC_COL.amount - 1] === 'number' &&
    String(values[INC_COL.id - 1]).trim() !== '';
}

/** One Income row (an array of cells) as an object the app understands. */
function rowToIncome(row, tz) {
  const date = row[INC_COL.date - 1];
  return {
    id: String(row[INC_COL.id - 1]),
    date: date instanceof Date ? Utilities.formatDate(date, tz, 'yyyy-MM-dd') : String(date),
    source: String(row[INC_COL.source - 1]),
    description: String(row[INC_COL.description - 1]),
    amount: Number(row[INC_COL.amount - 1]) || 0
  };
}

/** That month's income ('2026-12'), newest first. Fills in missing IDs first. */
function getMonthIncome(month, tz) {
  const sheet = getTab(INCOME_TAB);
  fillMissingIds(sheet, INC_COL.id);
  const income = [];
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    sheet.getRange(2, 1, lastRow - 1, INC_NUM_COLS).getValues().forEach(function (row) {
      if (!(row[INC_COL.date - 1] instanceof Date)) return; // only real dates count
      const item = rowToIncome(row, tz);
      if (item.date.slice(0, 7) === month) income.push(item);
    });
  }
  income.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return income;
}


/** True if this row's ID cell (Expenses G by default) is exactly this ID. */
function rowStillHasId(sheet, row, id, idCol) {
  return String(sheet.getRange(row, idCol || EXP_COL.id).getValue()) === id;
}

/**
 * Adds one row to the Deleted tab: the time now, then seven cells in the
 * Expenses layout (B to H), then the Kind (I): 'Expense' or 'Income'. For
 * income, deleteIncome puts its cells in that layout first.
 * Skips it if the Deleted tab already has the same row (an earlier try that
 * copied it but didn't get to delete it). Reads the copy back to check it
 * landed.
 */
function copyToDeletedTab(values, id, kind) {
  kind = kind || 'Expense';
  const tab = getDeletedTab();
  const lastRow = tab.getLastRow();
  if (lastRow >= 2) {
    const copies = tab.getRange(2, DELETED_ID_COL, lastRow - 1, 1)
      .createTextFinder(id).matchEntireCell(true).matchCase(true).findAll();
    const alreadyCopied = copies.some(function (cell) {
      const copy = tab.getRange(cell.getRow(), 2, 1, EXP_NUM_COLS + 1).getValues()[0];
      const copyKind = String(copy.pop()) || 'Expense'; // blank = an expense, from before Kind
      return copyKind === kind && sameCells(copy, values);
    });
    if (alreadyCopied) {
      console.log('Deleted tab already has this row (from an earlier try). Not copying it again.');
      return;
    }
  }

  const row = lastRow + 1;
  tab.getRange(row, 1, 1, EXP_NUM_COLS + 2).setValues([[new Date()].concat(values, [kind])]);
  SpreadsheetApp.flush();
  const copy = tab.getRange(row, 2, 1, EXP_NUM_COLS + 1).getValues()[0];
  if (String(copy.pop()) !== kind || !sameCells(copy, values)) {
    throw new Error('The copy on the Deleted tab did not save. Nothing was deleted. It will be tried again.');
  }
}

/** True if two rows of cells hold the same values (dates compared by time). */
function sameCells(a, b) {
  function key(cell) {
    return cell instanceof Date ? 'date:' + cell.getTime() : typeof cell + ':' + String(cell);
  }
  return a.length === b.length && a.every(function (cell, i) { return key(cell) === key(b[i]); });
}

/**
 * The Deleted tab. Creates it (at the end, with a header row) if it's
 * missing. On a tab from before the Kind column, it adds "Kind" to I1.
 */
function getDeletedTab() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let tab = spreadsheet.getSheetByName(DELETED_TAB);
  if (tab) {
    if (tab.getMaxColumns() < DELETED_KIND_COL) {
      tab.insertColumnsAfter(tab.getMaxColumns(), DELETED_KIND_COL - tab.getMaxColumns());
    }
    const kindHeader = tab.getRange(1, DELETED_KIND_COL);
    if (kindHeader.getValue() === '') {
      kindHeader.setValue('Kind').setFontWeight('bold');
      SpreadsheetApp.flush();
      console.log('Added the Kind column (I) to the ' + DELETED_TAB + ' tab.');
    }
    return tab;
  }

  tab = spreadsheet.insertSheet(DELETED_TAB, spreadsheet.getNumSheets());
  tab.getRange(1, 1, 1, DELETED_HEADER.length).setValues([DELETED_HEADER]).setFontWeight('bold');
  tab.setFrozenRows(1);
  tab.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm'); // Deleted on
  tab.getRange('B2:B').setNumberFormat('yyyy-mm-dd');       // Date
  tab.getRange('E2:E').setNumberFormat('0.00');             // Amount
  SpreadsheetApp.flush();
  console.log('Created the ' + DELETED_TAB + ' tab.');
  return tab;
}

/**
 * Makes sure a row's cell rules (Data > Data validation) are the right ones:
 * - E To pay: a checkbox. This doesn't change its TRUE/FALSE value
 *   (insertCheckboxes would reset it to FALSE).
 * - C Description, D Amount, F Tag, G ID: no rule at all. A stray rule there
 *   (like the Category dropdown on Description) is removed, and logged first,
 *   so Executions shows where one turned up.
 * - A Date and B Category are left as the Sheet has them (their rules cover
 *   the whole column: a valid date, and the Category dropdown).
 */
function setRowRules(sheet, row) {
  clearStrayRules(sheet, row, 'after writing');
  sheet.getRange(row, EXP_COL.toPay).setDataValidation(
    SpreadsheetApp.newDataValidation().requireCheckbox().build());
  SpreadsheetApp.flush();
}

/**
 * Removes any cell rule from the columns of one row that should have none,
 * and logs each one found first, with when it was found ('before writing' or
 * 'after writing'), so Executions shows where stray rules turn up.
 * Expenses (the default): C Description, D Amount, F Tag, G ID.
 * Income (pass INCOME_NO_RULE_COLS): B Source, C Description, D Amount, E ID.
 */
const EXPENSE_NO_RULE_COLS = [EXP_COL.description, EXP_COL.amount, EXP_COL.tag, EXP_COL.id];
const INCOME_NO_RULE_COLS = [INC_COL.source, INC_COL.description, INC_COL.amount, INC_COL.id];

function clearStrayRules(sheet, row, when, columns) {
  const noRuleColumns = columns || EXPENSE_NO_RULE_COLS;
  noRuleColumns.forEach(function (col) {
    const cell = sheet.getRange(row, col);
    const rule = cell.getDataValidation();
    if (rule) {
      console.warn('Row ' + row + ' column ' + cell.getA1Notation().replace(/\d+/, '') +
        ' had a cell rule (' + rule.getCriteriaType() + ') ' + when + '. Removed it.');
      cell.clearDataValidations();
    }
  });
  SpreadsheetApp.flush();
}

/**
 * Looks for this ID in the ID column (Expenses G by default; for the Income
 * tab pass INC_COL.id and INC_NUM_COLS). Returns { row, values } (the row
 * number and its cells from A), or null if it isn't there.
 */
function findRowById(sheet, id, idCol, numCols) {
  idCol = idCol || EXP_COL.id;
  numCols = numCols || EXP_NUM_COLS;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const cell = sheet.getRange(2, idCol, lastRow - 1, 1)
    .createTextFinder(id).matchEntireCell(true).matchCase(true).findNext();
  if (!cell) return null;
  return { row: cell.getRow(), values: sheet.getRange(cell.getRow(), 1, 1, numCols).getValues()[0] };
}

/**
 * True if an Expenses row (cells A to G) has everything a saved expense
 * needs: a real date, a category, an amount and an ID.
 */
function isCompleteRow(values) {
  return values[EXP_COL.date - 1] instanceof Date &&
    String(values[EXP_COL.category - 1]).trim() !== '' &&
    typeof values[EXP_COL.amount - 1] === 'number' &&
    String(values[EXP_COL.id - 1]).trim() !== '';
}

/**
 * Turns '2026-11-24' into a real date at midnight on that day,
 * in the script's time zone (America/Los_Angeles).
 */
function parseDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw userError('Date must look like 2026-11-24, got "' + text + '".');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  // Catch impossible dates like 2026-02-31.
  if (date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw userError('Not a real date: "' + text + '".');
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
 * Everything the app needs for one month ('2026-12'; blank = this month):
 * - categories: the Budgets tab
 * - expenses: that month's expenses, newest first
 * - income: that month's income (the Income tab), newest first
 * - upcoming: recurring bills due that month that haven't been added yet,
 *   soonest first (due date after Last added and not after Last date)
 * - travel: that year's travel budget (Travel Budget tab, or null if the year
 *   isn't there) and every travel expense dated in that year, whatever the
 *   month, including future-dated ones
 * The app does the adding up (spent, left, % used) itself.
 */
function readMonth(month) {
  const tz = Session.getScriptTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  if (month == null || month === '') month = today.slice(0, 7);
  month = String(month);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw userError('Month must look like 2026-12, got "' + month + '".');
  }
  const year = month.slice(0, 4);

  const categories = getCategories();
  const travelNames = categories
    .filter(function (c) { return String(c.group).trim() === TRAVEL_GROUP; })
    .map(function (c) { return c.name; });

  const sheet = getTab(EXPENSES_TAB);
  fillMissingIds(sheet, EXP_COL.id);

  const expenses = [];
  let travelSpent = 0;
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, EXP_NUM_COLS).getValues();
    rows.forEach(function (row) {
      // Only real dates count (same rule as the summary tabs).
      if (!(row[EXP_COL.date - 1] instanceof Date)) return;
      const expense = rowToExpense(row, tz);
      if (expense.date.slice(0, 4) === year && travelNames.indexOf(expense.category) !== -1) {
        travelSpent += expense.amount;
      }
      if (expense.date.slice(0, 7) === month) expenses.push(expense);
    });
  }

  // Newest first. The dates are 'yyyy-MM-dd' text, so comparing them as text works.
  expenses.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });

  return {
    ok: true,
    month: month,
    today: today,
    categories: categories,
    expenses: expenses,
    income: getMonthIncome(month, tz),
    upcoming: getUpcomingBills(month, tz),
    travel: {
      year: Number(year),
      budget: getTravelBudget(Number(year)),
      spent: roundCents(travelSpent)
    }
  };
}

/**
 * One Expenses row (an array of cells) as an object the app understands.
 */
function rowToExpense(row, tz) {
  const date = row[EXP_COL.date - 1];
  return {
    id: String(row[EXP_COL.id - 1]),
    date: date instanceof Date ? Utilities.formatDate(date, tz, 'yyyy-MM-dd') : String(date),
    category: String(row[EXP_COL.category - 1]),
    description: String(row[EXP_COL.description - 1]),
    amount: Number(row[EXP_COL.amount - 1]) || 0,
    toPay: row[EXP_COL.toPay - 1] === true,
    tag: String(row[EXP_COL.tag - 1])
  };
}

/**
 * The recurring bills due in a month ('2026-12') that haven't been added yet,
 * soonest first. Uses the same date rules as the 5am job (readBill and
 * billDueDates), so the app and the job always agree.
 */
function getUpcomingBills(month, tz) {
  const sheet = getTab(RECURRING_TAB);
  const lastRow = sheet.getLastRow();
  const upcoming = [];
  if (lastRow < 2) return upcoming;

  const rows = sheet.getRange(2, 1, lastRow - 1, REC_NUM_COLS).getValues();
  rows.forEach(function (row, i) {
    if (row.every(function (cell) { return cell === ''; })) return; // blank row
    try {
      const bill = readBill(row, tz);
      upcomingInMonth(bill.first, bill.last, bill.lastAdded, bill.stepMonths, month).forEach(function (due) {
        upcoming.push({
          date: due,
          category: bill.category,
          description: bill.description,
          amount: roundCents(bill.amount || 0)
        });
      });
    } catch (err) {
      // A broken row is logged and left out, the same as in the 5am job.
      Logger.log('Recurring row ' + (i + 2) + ' left out of Upcoming: ' + err.message);
    }
  });

  upcoming.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  return upcoming;
}

/**
 * The travel budget for a year: looks up the year in column A of the Travel
 * Budget tab (rows 6 to 15) and reads column D. null if the year isn't there
 * or D is blank.
 */
function getTravelBudget(year) {
  const sheet = getTab(TRAVEL_BUDGET_TAB);
  const numRows = TRAVEL_LAST_ROW - TRAVEL_FIRST_ROW + 1;
  const rows = sheet.getRange(TRAVEL_FIRST_ROW, 1, numRows, TRAVEL_BUDGET_COL).getValues();
  for (let i = 0; i < rows.length; i++) {
    const cell = rows[i][TRAVEL_YEAR_COL - 1];
    const rowYear = cell instanceof Date ? cell.getFullYear() : Number(cell);
    if (rowYear === year) {
      const budget = rows[i][TRAVEL_BUDGET_COL - 1];
      return budget === '' || !isFinite(Number(budget)) ? null : Number(budget);
    }
  }
  return null;
}

/** Rounds to whole cents, so 0.1 + 0.2 shows as 0.3 and not 0.30000000000000004. */
function roundCents(amount) {
  return Math.round(amount * 100) / 100;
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
 * Returns the row numbers it gave a new ID (and logs them).
 */
function fillMissingIds(sheet, idCol) {
  const filled = [];
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return filled;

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
      filled.push(i + 2);
    } else if (id !== '') {
      seen[id] = true;
    }
  });

  if (filled.length > 0) {
    console.log(sheet.getName() + ': gave a new ID to row(s) ' + filled.join(', '));
  }
  return filled;
}

/**
 * Runs by itself every time you edit the Sheet by hand (a "simple trigger").
 * It isn't run by the script's own writes, and the web app doesn't need it.
 * If you edited the Expenses or Income tab, it fills in missing or
 * duplicate IDs on that tab. It never writes anything but the ID column.
 *
 * It logs which cells were changed by hand (Executions > click the run), so
 * if a cell changes unexpectedly you can see what the edit was. For a single
 * cell it also logs the old and new value; for a paste or a delete over
 * several cells, Google only gives the range.
 */
function onEdit(e) {
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  console.log('onEdit: ' + name + '!' + e.range.getA1Notation() + ' changed by hand' +
    (e.oldValue !== undefined || e.value !== undefined
      ? ' (old: ' + JSON.stringify(e.oldValue) + ', new: ' + JSON.stringify(e.value) + ')'
      : ''));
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
  const bill = readBill(row, tz);
  const plan = recurringPlan(bill.first, bill.last, bill.lastAdded, bill.stepMonths, today, earliestAllowed);
  plan.skipped.forEach(function (d) {
    Logger.log('Recurring row ' + rowNumber + ': NOT adding ' + d +
      ' because it is before ' + earliestAllowed + '. Check the First date and Last added.');
  });

  const added = [];
  plan.toAdd.forEach(function (due) {
    added.push(addExpenseLocked({
      date: due,
      category: bill.category,
      description: bill.description,
      amount: bill.amount,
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
 * Reads one Recurring row (an array of cells). Throws a plain error if the
 * Repeats or a date is wrong. Used by the 5am job and by Upcoming.
 */
function readBill(row, tz) {
  const repeats = String(row[REC_COL.repeats - 1]).trim().toLowerCase();
  let stepMonths;
  if (repeats === 'monthly') stepMonths = 1;
  else if (repeats === 'yearly') stepMonths = 12;
  else throw new Error('Repeats must be Monthly or Yearly, got "' + row[REC_COL.repeats - 1] + '".');

  return {
    description: String(row[REC_COL.description - 1]).trim(),
    category: String(row[REC_COL.category - 1]).trim(),
    amount: Number(row[REC_COL.amount - 1]),
    stepMonths: stepMonths,
    first: cellToYmd(row[REC_COL.firstDate - 1], tz, 'First date', false),
    last: cellToYmd(row[REC_COL.lastDate - 1], tz, 'Last date', true),
    lastAdded: cellToYmd(row[REC_COL.lastAdded - 1], tz, 'Last added', true)
  };
}

/**
 * The heart of the recurring rules: every due date of one bill that is
 * after lastAdded, not after last (the bill's Last date), and not after upTo,
 * oldest first. The 5am job and Upcoming both use this, so they always agree.
 * It only does date math and doesn't touch the Sheet, so testRecurringDates can
 * check it with made-up dates. All dates are 'yyyy-MM-dd' text, which sorts and
 * compares correctly as text. last and lastAdded may be null (blank in the Sheet).
 */
function billDueDates(first, last, lastAdded, stepMonths, upTo) {
  const dates = [];
  for (let n = 0; ; n++) {
    const due = addMonths(first, n * stepMonths);
    if (due > upTo) break;                       // past the end we asked about
    if (last && due > last) break;               // the bill has ended
    if (lastAdded && due <= lastAdded) continue; // already added
    dates.push(due);
  }
  return dates;
}

/**
 * For the 5am job: which due dates to add (up to today) and which to skip
 * because they're too old (before earliestAllowed: logged, never added).
 */
function recurringPlan(first, last, lastAdded, stepMonths, today, earliestAllowed) {
  const toAdd = [];
  const skipped = [];
  billDueDates(first, last, lastAdded, stepMonths, today).forEach(function (due) {
    if (due < earliestAllowed) skipped.push(due);
    else toAdd.push(due);
  });
  return { toAdd: toAdd, skipped: skipped };
}

/**
 * For Upcoming: the due dates in one month ('2026-12') that haven't been
 * added yet.
 */
function upcomingInMonth(first, last, lastAdded, stepMonths, month) {
  const start = month + '-01';
  return billDueDates(first, last, lastAdded, stepMonths, lastDayOfMonth(month))
    .filter(function (due) { return due >= start; });
}

/** '2027-02' -> '2027-02-28' */
function lastDayOfMonth(month) {
  const parts = month.split('-').map(Number);
  const days = new Date(parts[0], parts[1], 0).getDate(); // day 0 = last day of the month before
  return month + '-' + pad2(days);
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

// Adds up this month the way the app's Dashboard will, so you can compare each
// line with the Dashboard tab in the Sheet. Doesn't change anything.
function testMonthSummary() {
  const data = readMonth();
  Logger.log('Month ' + data.month + ' (today ' + data.today + ')');
  data.categories.forEach(function (c) {
    if (String(c.per).trim().toLowerCase() === 'year') return; // Travel: see below
    const spent = roundCents(data.expenses
      .filter(function (e) { return e.category === c.name; })
      .reduce(function (sum, e) { return sum + e.amount; }, 0));
    const upcoming = roundCents(data.upcoming
      .filter(function (u) { return u.category === c.name; })
      .reduce(function (sum, u) { return sum + u.amount; }, 0));
    const remaining = roundCents(c.budget - spent - upcoming);
    const used = c.budget ? Math.round((spent + upcoming) / c.budget * 100) + '%' : '-';
    Logger.log(c.name + ' (' + c.group + '): budget ' + c.budget + ', spent ' + spent +
      ', upcoming ' + upcoming + ', remaining ' + remaining + ', used ' + used);
  });
  Logger.log('Upcoming bills: ' + JSON.stringify(data.upcoming));
  Logger.log('Travel ' + data.travel.year + ': spent ' + data.travel.spent + ' of budget ' + data.travel.budget +
    ' (all travel dated in ' + data.travel.year + ')');
}

// Sends the same expense twice with the same ID, like the app retrying after a
// lost reply. Only ONE row should be added. Delete that row by hand afterwards.
function testAddSameIdTwice() {
  const id = 'test-' + Utilities.getUuid();
  const expense = { id: id, category: 'Groceries', amount: 1.23, description: 'Test same ID twice (delete me)' };
  const first = addExpense(expense);
  const second = addExpense(expense);
  const rows = getTab(EXPENSES_TAB).getRange('G:G').createTextFinder(id).matchEntireCell(true).findAll().length;
  Logger.log('First send: ' + JSON.stringify(first));
  Logger.log('Second send: ' + JSON.stringify(second));
  Logger.log((rows === 1 && second.alreadyAdded === true ? 'PASS' : 'FAIL') +
    ': rows with this ID = ' + rows + ' (should be 1), second send alreadyAdded = ' + second.alreadyAdded + ' (should be true)');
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
  Logger.log('4b. Read last month (should be ok: true, "month" one month back):');
  Logger.log(send({ passcode: passcode, action: 'month',
    month: startOfLastMonth(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')).slice(0, 7) }).slice(0, 120) + '...');
  Logger.log('4c. Bad month (should be ok: false, Month must look like 2026-12):');
  Logger.log(send({ passcode: passcode, action: 'month', month: 'December' }));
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

// Adds a test row, edits it twice, tries a bad edit, then deletes it, and
// checks each step. Every line should start with PASS.
// Afterwards: no test row on the Expenses tab, and ONE test row on the Deleted
// tab (the copy). Delete that copy by hand once you've looked at it.
// If a step fails halfway, the test still deletes its row from Expenses
// before stopping (the log says so).
function testEditAndDelete() {
  const id = 'test-' + Utilities.getUuid();
  try {
    editAndDeleteSteps(id);
  } finally {
    const sheet = getTab(EXPENSES_TAB);
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const leftover = findRowById(sheet, id);
      if (leftover && rowStillHasId(sheet, leftover.row, id)) {
        sheet.deleteRow(leftover.row);
        SpreadsheetApp.flush();
        Logger.log('Cleaned up: a step failed, so the test deleted its row ' + leftover.row + ' from Expenses.');
      }
    } finally {
      lock.releaseLock();
    }
  }
}

// The steps of testEditAndDelete.
function editAndDeleteSteps(id) {
  const tz = Session.getScriptTimeZone();
  const sheet = getTab(EXPENSES_TAB);
  function check(label, ok, detail) {
    Logger.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' (' + detail + ')' : ''));
  }
  function rowsWithId(tab, col, id) {
    return tab.getRange(1, col, Math.max(tab.getLastRow(), 1), 1)
      .createTextFinder(id).matchEntireCell(true).findAll().length;
  }
  function current(id) {
    const found = findRowById(sheet, id);
    return found ? rowToExpense(found.values, tz) : null;
  }

  const yesterday = Utilities.formatDate(new Date(Date.now() - 24 * 60 * 60 * 1000), tz, 'yyyy-MM-dd');

  // 1. Add
  addExpense({ id: id, category: 'Groceries', amount: 1.23, description: 'Test edit (delete me)' });
  check('1. Added the test row', current(id) !== null);

  // 2. Edit to a negative amount: it must stay negative.
  editExpense({ id: id, category: 'Groceries', amount: -1.23, description: 'Test edit (delete me)' });
  check('2. A negative amount stays negative', current(id).amount === -1.23, 'amount ' + current(id).amount);

  // 3. Edit every field.
  editExpense({ id: id, category: 'Eating out', amount: 4.56, date: yesterday,
    description: 'Test edit, changed (delete me)', tag: 'Test', toPay: true });
  const e = current(id);
  check('3. Every field changed', e.category === 'Eating out' && e.amount === 4.56 && e.date === yesterday &&
    e.description === 'Test edit, changed (delete me)' && e.tag === 'Test' && e.toPay === true, JSON.stringify(e));
  check('3. Still one row with this ID', rowsWithId(sheet, EXP_COL.id, id) === 1);

  // 4. A bad edit is rejected and changes nothing.
  try {
    editExpense({ id: id, category: 'Pizza', amount: 1 });
    check('4. Bad edit rejected', false, 'it was NOT rejected');
  } catch (err) {
    check('4. Bad edit rejected', true, err.message);
  }
  check('4. Row unchanged after the bad edit', JSON.stringify(current(id)) === JSON.stringify(e));

  // 5. Delete: copied to the Deleted tab, gone from Expenses.
  const result = deleteExpense({ id: id });
  const deletedTab = getDeletedTab();
  check('5. Deleted', !!result.deleted && current(id) === null);
  check('5. One copy on the Deleted tab', rowsWithId(deletedTab, DELETED_ID_COL, id) === 1);
  const copyCell = deletedTab.getRange('H:H').createTextFinder(id).matchEntireCell(true).findNext();
  check('5. The copy says Kind "Expense"', !!copyCell &&
    deletedTab.getRange(copyCell.getRow(), DELETED_KIND_COL).getValue() === 'Expense');

  // 6. Deleting again (like a retry after a lost reply): nothing happens.
  const again = deleteExpense({ id: id });
  check('6. Second delete says alreadyGone', again.alreadyGone === true);
  check('6. Still one copy on the Deleted tab', rowsWithId(deletedTab, DELETED_ID_COL, id) === 1);

  // 7. Editing an ID that isn't there: a clear error, nothing written.
  try {
    editExpense({ id: id, category: 'Groceries', amount: 1 });
    check('7. Edit of a missing ID rejected', false, 'it was NOT rejected');
  } catch (err) {
    check('7. Edit of a missing ID rejected', err.notFound === true, err.message);
  }
  check('7. No row came back', current(id) === null);
}

// Adds a test income, sends it again (a retry), edits it, tries a bad edit,
// checks that reading the month returns it, then deletes it. Every line
// should start with PASS.
// Afterwards: no test row on the Income tab, and ONE test row on the Deleted
// tab with Kind "Income". Delete that copy by hand once you've looked at it.
// If a step fails halfway, the test still deletes its row from Income.
function testIncome() {
  const id = 'test-' + Utilities.getUuid();
  try {
    incomeSteps(id);
  } finally {
    const sheet = getTab(INCOME_TAB);
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const leftover = findRowById(sheet, id, INC_COL.id, INC_NUM_COLS);
      if (leftover && rowStillHasId(sheet, leftover.row, id, INC_COL.id)) {
        sheet.deleteRow(leftover.row);
        SpreadsheetApp.flush();
        Logger.log('Cleaned up: a step failed, so the test deleted its row ' + leftover.row + ' from Income.');
      }
    } finally {
      lock.releaseLock();
    }
  }
}

// The steps of testIncome.
function incomeSteps(id) {
  const tz = Session.getScriptTimeZone();
  const sheet = getTab(INCOME_TAB);
  function check(label, ok, detail) {
    Logger.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' (' + detail + ')' : ''));
  }
  function current() {
    const found = findRowById(sheet, id, INC_COL.id, INC_NUM_COLS);
    return found ? rowToIncome(found.values, tz) : null;
  }
  function rowsWithId(tab, col) {
    return tab.getRange(1, col, Math.max(tab.getLastRow(), 1), 1)
      .createTextFinder(id).matchEntireCell(true).findAll().length;
  }
  const yesterday = Utilities.formatDate(new Date(Date.now() - 24 * 60 * 60 * 1000), tz, 'yyyy-MM-dd');

  // 1. Add, then the same again (like the app retrying after a lost reply).
  addIncome({ id: id, source: 'Paycheck', amount: 1.23, description: 'Test income (delete me)' });
  check('1. Added the test income', current() !== null);
  const retry = addIncome({ id: id, source: 'Paycheck', amount: 1.23, description: 'Test income (delete me)' });
  check('1. A retry adds nothing', retry.alreadyAdded === true && rowsWithId(sheet, INC_COL.id) === 1);

  // 2. Edit every field.
  editIncome({ id: id, source: 'Bonus', amount: 4.56, date: yesterday, description: 'Test income, changed (delete me)' });
  const e = current();
  check('2. Every field changed', e.source === 'Bonus' && e.amount === 4.56 && e.date === yesterday &&
    e.description === 'Test income, changed (delete me)', JSON.stringify(e));
  check('2. Still one row with this ID', rowsWithId(sheet, INC_COL.id) === 1);

  // 3. Bad edits are rejected and change nothing.
  [{ id: id, source: 'Bonus', amount: 0 }, { id: id, source: '', amount: 5 }].forEach(function (bad) {
    try {
      editIncome(bad);
      check('3. Bad edit rejected', false, 'NOT rejected: ' + JSON.stringify(bad));
    } catch (err) {
      check('3. Bad edit rejected', true, err.message);
    }
  });
  check('3. Row unchanged after the bad edits', JSON.stringify(current()) === JSON.stringify(e));

  // 4. Reading the month returns it.
  const month = readMonth(yesterday.slice(0, 7));
  const listed = (month.income || []).filter(function (i) { return i.id === id; })[0];
  check('4. readMonth lists it under income', !!listed && listed.amount === 4.56 && listed.source === 'Bonus');

  // 5. Delete: copied to the Deleted tab with Kind "Income", gone from Income.
  const result = deleteIncome({ id: id });
  const deletedTab = getDeletedTab();
  check('5. Deleted', !!result.deleted && current() === null);
  check('5. One copy on the Deleted tab', rowsWithId(deletedTab, DELETED_ID_COL) === 1);
  const copyCell = deletedTab.getRange('H:H').createTextFinder(id).matchEntireCell(true).findNext();
  const copy = copyCell ? deletedTab.getRange(copyCell.getRow(), 1, 1, DELETED_KIND_COL).getValues()[0] : [];
  check('5. The copy: Source in C, Amount in E, F and G blank, Kind "Income"',
    copy[2] === 'Bonus' && copy[4] === 4.56 && copy[5] === '' && copy[6] === '' && copy[8] === 'Income',
    JSON.stringify(copy.slice(1)));

  // 6. Deleting again: nothing happens.
  const again = deleteIncome({ id: id });
  check('6. Second delete says alreadyGone', again.alreadyGone === true);
  check('6. Still one copy on the Deleted tab', rowsWithId(deletedTab, DELETED_ID_COL) === 1);

  // 7. Editing an ID that isn't there: a clear error, nothing written.
  try {
    editIncome({ id: id, source: 'Bonus', amount: 1 });
    check('7. Edit of a missing ID rejected', false, 'it was NOT rejected');
  } catch (err) {
    check('7. Edit of a missing ID rejected', err.notFound === true, err.message);
  }
  check('7. No row came back', current() === null);
}

// Pretends to be the app sending income requests. Changes nothing in the
// Sheet (it only uses an ID that isn't there). Logs each reply.
function testDoPostIncome() {
  const passcode = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  function send(body) {
    return doPost({ postData: { contents: JSON.stringify(body) } }).getContent();
  }
  const missing = 'missing-' + Utilities.getUuid();

  Logger.log('1. addIncome with a wrong passcode (should be ok: false, badPasscode: true):');
  Logger.log(send({ passcode: 'wrong', action: 'addIncome', source: 'Paycheck', amount: 1 }));
  Logger.log('2. addIncome with no source (should be ok: false, Pick a source):');
  Logger.log(send({ passcode: passcode, action: 'addIncome', amount: 1 }));
  Logger.log("3. editIncome an ID that isn't there (should be ok: false, notFound: true, \"This income isn't...\"):");
  Logger.log(send({ passcode: passcode, action: 'editIncome', id: missing, source: 'Paycheck', amount: 1 }));
  Logger.log("4. deleteIncome an ID that isn't there (should be ok: true, alreadyGone: true):");
  Logger.log(send({ passcode: passcode, action: 'deleteIncome', id: missing }));
  Logger.log('5. Read this month (should include "income":[...], empty if there is none):');
  const reply = JSON.parse(send({ passcode: passcode, action: 'month' }));
  Logger.log('ok: ' + reply.ok + ', income entries: ' + (reply.income ? reply.income.length : 'MISSING'));
}

// Looks for which write puts a stray rule on a row's Description (or another
// cell that should have none). It works on a temporary COPY of the Expenses
// tab, deleted at the end, so the real tab isn't touched. For each write it
// logs the rule on every cell A to G of that row ("-" = none):
// Part 1 writes the way the app did until now (the ID alone, then A to G in
// one go); Part 2 writes one cell at a time, A to G.
function testWhereRulesComeFrom() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const name = 'Rule test (delete me)';
  const old = spreadsheet.getSheetByName(name); // left over from a run that stopped
  if (old) spreadsheet.deleteSheet(old);
  const copy = getTab(EXPENSES_TAB).copyTo(spreadsheet).setName(name);

  function rulesOn(row) {
    return 'ABCDEFG'.split('').map(function (letter, i) {
      const rule = copy.getRange(row, i + 1).getDataValidation();
      return letter + ' ' + (rule ? rule.getCriteriaType() : '-');
    }).join(' | ');
  }
  function step(label, row, write) {
    try {
      write();
      SpreadsheetApp.flush();
      Logger.log(label + ': ' + rulesOn(row));
    } catch (err) {
      Logger.log(label + ' FAILED (' + err.message + '): ' + rulesOn(row));
    }
  }

  try {
    const today = parseDate(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'));
    const cells = [today, 'Groceries', 'Rule test', 1.23, false, 'Test', 'rule-test-id'];

    const row = nextEmptyRow(copy);
    Logger.log('Part 1, row ' + row + ' (the ID alone, then A to G in one go)');
    Logger.log('Before writing: ' + rulesOn(row));
    step('After the ID (G) alone', row, function () { copy.getRange(row, EXP_COL.id).setValue(cells[6]); });
    step('After A to G in one go', row, function () { copy.getRange(row, 1, 1, EXP_NUM_COLS).setValues([cells]); });

    const row2 = row + 1;
    Logger.log('Part 2, row ' + row2 + ' (one cell at a time)');
    Logger.log('Before writing: ' + rulesOn(row2));
    cells.forEach(function (value, i) {
      step('After ' + 'ABCDEFG'[i], row2, function () { copy.getRange(row2, i + 1).setValue(value); });
    });
  } finally {
    spreadsheet.deleteSheet(copy);
    Logger.log('Deleted the temporary tab "' + name + '".');
  }
}

// Pretends to be the app sending edit and delete requests for an ID that
// isn't in the Sheet. Changes nothing. Logs each reply.
function testDoPostEditDelete() {
  const passcode = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  function send(body) {
    return doPost({ postData: { contents: JSON.stringify(body) } }).getContent();
  }
  const missing = 'missing-' + Utilities.getUuid();

  Logger.log('1. Edit with a wrong passcode (should be ok: false, badPasscode: true):');
  Logger.log(send({ passcode: 'wrong', action: 'edit', id: missing, category: 'Groceries', amount: 1 }));
  Logger.log('2. Edit with no ID (should be ok: false, ID is missing):');
  Logger.log(send({ passcode: passcode, action: 'edit', category: 'Groceries', amount: 1 }));
  Logger.log("3. Edit an ID that isn't there (should be ok: false, notFound: true):");
  Logger.log(send({ passcode: passcode, action: 'edit', id: missing, category: 'Groceries', amount: 1 }));
  Logger.log("4. Delete an ID that isn't there (should be ok: true, alreadyGone: true):");
  Logger.log(send({ passcode: passcode, action: 'delete', id: missing }));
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

  // Upcoming: due dates in a month that haven't been added yet.
  // Same made-up monthly bill: First Jan 15 2027, Last Jul 15 2027.
  function upcoming(lastAdded, month) {
    return upcomingInMonth('2027-01-15', '2027-07-15', lastAdded, 1, month);
  }
  check('Upcoming in Mar 2027, not added yet', upcoming('2027-02-15', '2027-03'), ['2027-03-15']);
  check('Upcoming in Mar 2027, already added', upcoming('2027-03-15', '2027-03'), []);
  check('Upcoming in May 2027, months ahead', upcoming('2027-02-15', '2027-05'), ['2027-05-15']);
  check('Upcoming in Aug 2027, after Last date', upcoming('2027-07-15', '2027-08'), []);
  check('Upcoming in Dec 2026, before First date', upcoming(null, '2026-12'), []);
  check('Upcoming, Jan 31 bill in February', upcomingInMonth('2027-01-31', null, '2027-01-31', 1, '2027-02'), ['2027-02-28']);
  check('Upcoming, yearly bill in its month', upcomingInMonth('2025-11-20', null, '2025-11-20', 12, '2026-11'), ['2026-11-20']);
  check('Upcoming, yearly bill in another month', upcomingInMonth('2025-11-20', null, '2025-11-20', 12, '2026-10'), []);
  check('Last day of Feb 2028 (leap year)', lastDayOfMonth('2028-02'), '2028-02-29');
}

// Runs the real recurring job once, the same as the daily trigger does.
// It may add real rows to the Expenses tab. Read the log to see what it did.
function testAddRecurring() {
  const added = addRecurringExpenses();
  Logger.log(JSON.stringify(added, null, 2));
}
