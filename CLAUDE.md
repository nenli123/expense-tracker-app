# Expense tracker

## About me and how to work with me
- I'm a beginner. I'm building this app to learn and to have something I use every day.
- After each change, explain in plain English what you did, why, and which files changed.
- Keep the tech simple: plain HTML, CSS and JavaScript. No frameworks or build tools unless I ask.
- Work in small steps. After each step, tell me exactly how to test it, then stop so I can try it before you move on.
- When a step happens outside VS Code (Google Sheets, Apps Script, GitHub, hosting), walk me through it click by click.
- Before running a terminal command, tell me in one sentence what it does.
- If I ask "why", explain the idea behind it, not just the fix.

## What the app does
- A web app I add to my iPhone home screen so it opens like a normal app.
- Dashboard: the headline "Total spent", "$1,240 / $1,950" (what's used, spent + upcoming, over the budget; the budget part in a slightly lighter grey) and "$710 remaining" (or "$X over" in red) for the Food, Needs and Wants groups, with a ring; one card per group (Food, Needs, Wants) with "$420 / $700" on the right, a bar, and "$280 remaining" under it (over budget: a red bar and "$X over" in red, the right side stays normal); then, on the current month, "At a glance" (below), as in design-mockup.html screen 1. On other months, a one-line Travel fact instead ("Travel 2027 · $900 of $10,000", hidden when that year's travel budget is missing or $0). There are no Rent or Income lines any more. A + button to log an expense. It also counts expenses still waiting in the outbox. When the app opens, it shows the numbers from last time straight away (this month, last month and next month are kept on the phone), then updates them when the Sheet answers. At the very bottom, small faint text shows the running version (like "v14", the ?v= number). The Dashboard fits on the iPhone without scrolling, with the version showing.
- "At a glance" (current month only, under the cards; design-mockup.html screen 1 and its rules): 4 boxes, 2×2, whole dollars, "N/A" in grey with no signal. Green signal = good, orange = watch out (brighter shades in dark mode).
  - "November spending" (last month's name): last month's Food + Needs + Wants spending (no Rent, Travel or upcoming), signal = spending − that month's budget ("+$60" orange, "−$130" green). N/A if last month has no expenses in them.
  - "Projected spending": this month's Food + Needs + Wants at the current pace, the same as the income list's "On track" projection (below) without Rent and Travel; signal = projected − budget. N/A on days 1–5.
  - "November cash flow": last month's income − all its spending (Rent and Travel too), the Sheet's Cash flow "Saved"; signal = % of income, green (orange if negative). N/A if last month has no income. Tapping it opens the income list on the current month (the only way in from the Dashboard; swipe right for last month).
  - "Travel left · 2027": this year's travel budget − travel spent this year; next year's if this year has none (taken from a month of next year kept on the phone; in December, next month). Signal = % left: green, orange under 20%, red over. N/A if there's no budget.
  - Last month and next month are loaded in the background (kept on the phone), and the boxes update when they arrive.
- The income list's percentage (under its total; negative ones show as "−15%"):
  - Past and future months: "Saved $900 · 28%", the same as the Cash flow section on the Sheet's Dashboard tab: (income − all spending) ÷ income, where all spending is every expense dated in the month, in every category (Rent and Travel too; upcoming bills don't count).
  - The current month (by the phone's date): "On track for 9%", a projection, so it doesn't match the Sheet. Projected spending = bills charged (this month's expenses tagged Recurring) + bills to come (the upcoming bills: recurring bills still due this month that the 5am job hasn't added, the same as the Recurring tab's Next date in this month) + Travel (this month's Travel expenses) + everyday spending (every other expense this month, outbox included) ÷ days passed (counting today) × days in the month. Only everyday spending is stretched. Each bill counts exactly once: as "to come" until the job adds it (on its due day too, before 5am Pacific), then as "charged".
  - Income and expenses still in the outbox count straight away.
- Changing months: the ‹ › arrows or swiping sideways on the Dashboard, a Category page, an Expense list or the income list (swipe left = next month). The chosen month carries through every page: picking March and tapping Food shows March's Food. A month in another year shows the year ("March 2027") and a small Today button under the header that jumps back to this month. Coming back to the app after more than 30 minutes resets it to the current month.
- Instant months: after the month on screen has loaded, the month before and the month after are quietly loaded in the background (only ones not loaded yet), so swiping to them is instant. This never delays the month on screen.
- Coming back to the app within 30 minutes keeps me on the page (and month) I was on: Dashboard, Category page, Expense list, income list, Log expense or income, Edit expense or income. After 30 minutes away, or after the app was fully closed, it opens on the Dashboard. The exception: if I'm in the middle of typing an expense, it stays on (or reopens) the Log page with what I typed. A half-typed expense is kept on the phone as a draft until I save it or leave Log expense (house icon or back swipe). A draft I haven't changed for 30 minutes is thrown away, so coming back later always starts on the Dashboard. A half-typed income is kept the same way (the draft remembers the mode). Edit expense and Edit income are different: unsaved changes are never kept as a draft, so after 30 minutes away (or a full close) they're dropped and the app opens on the Dashboard.
- The dashboard shows an Upcoming amount for each category. Upcoming is the recurring bills from the Recurring tab that are due later in the month and haven't been logged yet (the due date is after Last added and not after Last date). Remaining = Budget - Spent - Upcoming, and % used counts Spent + Upcoming. The Dashboard tab in the Sheet works this way, and the app's pages match it.
- Category page (design-mockup.html screen 2): tapping Food or Wants on the Dashboard opens it. The group's summary and ring, one card per category (monthly budgets), then "Recent in [group]": the 3 newest expenses across the group, on two lines like the Expense list's rows (the description on top, "Eating out · Dec 14" under it, the amount on the right; a long name ends in "…"; no description = the category name with just the date under it). Tapping a card or a Recent row opens that category's Expense list. An empty Recent shows "Nothing yet".
- Expense list (screen 3): one category for the month. Its summary and ring, then "Coming up" (recurring bills still due this month, soonest first, lighter text with the repeat icon and their total; hidden when nothing is due), then "Spent" (newest first; an old row with a negative amount shows green with a minus sign; rows tagged Recurring get the repeat icon; "Nothing yet" when empty). "Total spent" (Spent only) is pinned at the bottom, and only the list scrolls. A group with only one category (today: Needs) skips its Category page: tapping it on the Dashboard opens the Expense list directly. Expenses still in the outbox show on these pages too. Tapping a "Spent" row opens it on Edit expense; "Coming up" rows aren't in the Sheet yet, so they can't be tapped.
- Income list (laid out like an Expense list, rules in design-mockup.html): the summary without a ring ("Income", the month's total, and "On track for 9%" this month or "Saved $900 · 28%" in other months), then "Received" (newest first; the description, or the source if there's none, with "Dec 15 · Paycheck" under it; "Nothing yet" when empty), and "Total income" pinned at the bottom. Income still in the outbox shows too. Tapping a row opens Edit income.
- Going back: the house icon (Category page, Expense list, income list, Log expense or income, Edit expense or income) goes straight to the Dashboard. A swipe that starts within 36 pt of the left edge goes back one level: Category page → Dashboard, Expense list → the page that opened it, income list → Dashboard, Log expense or income → the page that opened it, Edit expense → the Expense list, Edit income → the income list. A swipe starting anywhere else changes the month. On the Dashboard there's nothing to go back to, so every swipe changes the month.
- The log-expense page: pick a category, type an amount. The + button opens it with no category selected, from any page (no pre-selecting). The date defaults to today, and the description is optional. It should be fast to use with one hand. The keyboard never opens by itself (not when the page opens, not when I pick a category); it appears only when I tap the amount, Description or Tag. After Save, it stays on the Log page: it shows "Saved ✓", clears the form and is ready for the next expense. The house icon goes back to the Dashboard, and the back swipe to the page that opened Log expense (both throw away anything half-typed). Under the amount is the Expense | Income switch. The + button always opens it as Log expense. There's no Refund: it was dropped, and a mistake is fixed by editing or deleting the expense.
- Log income (design-mockup.html screen 5): the same page with Income picked in the switch. Title "Log income", the amount in green, "Source" with 4 tiles (Paycheck, Bonus, Side income, Other, each with an icon; picked = green like a category, no check mark), and only Description and Date. "Save $X" saves to the Income tab through the outbox (instant "Saved ✓", works offline) and stays on Log income. The switch, the grid and Save stay in the same spot in both modes: the tiles are exactly as tall as the category grid, and the shorter details card leaves empty space above Save. Switching keeps the amount, description and date; the category and the source each stay picked in their own mode. The 4 sources live in the app (log.js, SOURCES), not in the Sheet.
- Edit expense: the Log page opened from a "Spent" row, with everything filled in (amount, category, description, date, tag, "I still owe someone"). Title "Edit expense", a red trash icon top right, and "Save changes" instead of "Save $X". No switch. An old row with a negative amount shows "−$12.00" in green and stays negative when saved. Save changes goes back to the list with the numbers updated at once; if nothing changed, nothing is sent. Editing a row the 5am job added (tagged Recurring) changes only that row, never the bill on the Recurring tab.
- Edit income: the same, opened from a row on the income list, in Income mode, titled "Edit income", with the trash icon, no switch, and "Save changes". A source that isn't one of the 4 tiles (typed in the Sheet by hand) shows no tile picked and is kept unless I tap one. Deleting works the same way, with Undo.
- Deleting: the trash icon deletes with no pop-up (the app never uses browser pop-ups) and goes back to the list, where the row is already gone. A bar at the bottom says "Deleted "Lunch" · Undo" for 5 seconds; the delete is only sent after that, so Undo just cancels it. The waiting delete is kept on the phone, so leaving or closing the app during those 5 seconds still deletes. A deleted recurring payment doesn't come back (its date isn't after Last added).
- The outbox (outbox.js) holds new expenses and income, edits and deletes, sends them in the order I made them, and keeps trying with no internet. Each item has a kind (expense or income; items from before income are expenses), which decides the Sheet action (add/edit/delete or addIncome/editIncome/deleteIncome); income items show in the outbox list as "Income · Dec 20 · Paycheck". Editing an expense still in the outbox changes it there (it reaches the Sheet once, with the new values); deleting it drops it, so the Sheet never hears of it. If the expense is being sent at that very moment, the change goes right after it. An edit whose expense is no longer in the Sheet (say I deleted it in the browser) changes nothing and shows "needs attention" with a clear message. In the outbox list, Delete (a new expense), Discard (a change) and Keep (a waiting delete) each work without a pop-up and can be undone.
- The line under the header: amber "2 expenses not in the Sheet yet ›" (red "needs attention" if the Sheet said no; tapping opens the outbox list). With no connection, a quiet grey "Offline · showing saved numbers" instead (not on Log expense); both at once are one line ("Offline · 2 expenses not in the Sheet yet ›"). When the connection comes back (or every 30 seconds while it's out), the month is read again by itself and the line goes away. Red text in a page is only for real errors.

## Data: the Google Sheet

The Sheet is the database. The backend is a Google Apps Script attached to the Sheet (Extensions > Apps Script), deployed as a web app. The front end talks to that web app.

The app only writes to the Expenses and Income tabs, plus the Deleted tab (a copy of each row it deletes). The one exception: the recurring-bills script also writes column G (Last added) on the Recurring tab.

Expenses tab:
- One row per expense. Row 1 is the header.
- Columns: A Date | B Category | C Description | D Amount | E To pay | F Tag | G ID
- Write Date as a real date (a JavaScript Date object), not text. The summary tabs only count real dates.
- Write Amount as a number. The app no longer logs refunds, but old rows may have a negative amount (a refund); the app shows it green with a minus and keeps it negative when editing.
- Category must exactly match a name in the Budgets tab.
- To pay is a checkbox: TRUE means I still owe someone for this expense. Default to FALSE.
- Tag is optional free text, used for trips or projects.
- The month an expense's date falls in is the month it counts toward.
- Cell rules: A has a date rule, B the Category dropdown (strict), E a checkbox; C, D, F and G have none. A stray Category dropdown sometimes turns up on C of a row being written (cause unknown; not in the script, and it didn't happen on a copy of the tab). So when writing a row, the script removes any rule on C, D, F and G before and after writing (logging "Removed it"), and writes C to G before A and B, so a stray strict rule can't block a save.
- Adding, editing and deleting all use the script lock. Editing rewrites all 7 columns in place; deleting copies the row to the Deleted tab first, then deletes the whole row. Both find the row by ID and check it once more right before writing, in case I sorted in the browser meanwhile.

Income tab:
- One row per payment I receive. Row 1 is the header.
- Columns: A Date | B Source | C Description | D Amount | E ID
- Amount is take-home pay after taxes (what lands in my bank account), including bonuses.
- Same rules for dates and amounts as the Expenses tab.
- Source is free text. The app offers 4 (Paycheck, Bonus, Side income, Other), kept in the app, not the Sheet; the script accepts any non-empty Source, so rows I type by hand are never blocked.
- Cell rules: A has a date rule; B to E have none. When writing a row, the script removes any rule on B to E before and after writing (logging "Removed it").
- The script adds (addIncome), edits (editIncome) and deletes (deleteIncome) income the same way as expenses: rows found by ID (column E), the script lock, the ID first in a new row, then the whole row in one write, read back to check. Each month's answer from the Sheet includes that month's income.

IDs (Expenses column G, Income column E):
- Every row needs a unique ID. The app uses IDs, never row numbers, to find a row to edit or delete, because row numbers change when I sort or delete rows.
- The Apps Script creates an ID whenever it adds a row (Utilities.getUuid() is fine).
- Exception: expenses and income saved in the app get their ID on the phone, before the first send (the outbox, outbox.js). If an add arrives with an ID that's already in the ID column, the script adds nothing, so a retry never adds a row twice. Save shows "Saved ✓" at once; the expense stays on the phone until the Sheet confirms it.
- I also add and edit rows by hand in the browser, and those rows start with a blank ID. The script must fill in missing IDs: with an onEdit trigger when I edit a row, and again whenever it reads the tab.
- If an edit's ID isn't in the ID column anymore (deleted in the browser), the script changes nothing and answers notFound with a clear message ("This expense/income isn't in the Sheet anymore"). If a delete's ID isn't there, it answers alreadyGone, which counts as done (a retry after a lost reply is safe).

Deleted tab (written only by the script):
- A copy of every expense and income deleted from the app, so I can restore it. Row 1 is the header.
- Columns: A Deleted on | B Date | C Category | D Description | E Amount | F To pay | G Tag | H ID | I Kind (B to H are the Expenses columns A to G, in the same order). Kind is "Expense" or "Income"; a blank Kind (rows from before the column) is an expense.
- An income copy: B Date | C Source | D Description | E Amount | F and G blank | H ID | I Income.
- The script creates the tab (at the end, with the header) if it's missing, and adds the Kind header to I1 if it's missing. A retry never makes a second copy.
- Nothing counts it: not the app, not the summary tabs.
- To restore an expense: copy B to H of it, then paste into the first empty row of Expenses with Paste special > Values only (Cmd+Shift+V). It keeps its old ID.
- To restore an income: copy B to E of it and paste values into the first empty row of the Income tab (A to D). The script gives it a new ID.

Recurring tab (bills that repeat, like rent and subscriptions):
- Row 1 is the header. Bills start in row 2.
- Columns: A Description | B Category | C Amount | D Repeats (Monthly or Yearly) | E First date | F Last date (blank = no end) | G Last added | H Next date
- The script writes only column G. H is a formula for me to look at, so the script never writes it.
- A bill's due dates are the First date plus 0, 1, 2... months (or years). They keep the First date's day of the month, and use the last day in shorter months (Jan 31, Feb 28, Mar 31), the same as EDATE in Sheets.
- Once a day, early in the morning, a time-driven trigger runs addRecurringExpenses. It adds every due date that's after Last added (starting from the First date if Last added is blank), up to today, and not after the Last date. Each one becomes an Expenses row: Date = the due date, the bill's Category, Description and Amount, To pay unticked, Tag "Recurring", and a new ID. Then it sets Last added to that date.
- Safety: it never adds anything dated before the 1st of last month. It logs those dates instead. It uses LockService so two runs can't add the same payment twice.

Budgets tab (read-only for the app):
- Starting in row 2: A Category | B Group (Food, Needs, Wants, Rent, Travel) | C Budget | D Per (Month or Year)
- Per = Month means the budget resets every month. Per = Year (currently only Travel) means it covers the whole calendar year, so the app compares it against all Travel expenses dated in that year, whatever the month, including future-dated ones (trips are logged by travel date, e.g. a July flight booked in November). Any month in 2027 shows all of 2027's travel against the 2027 budget.
- Categories are the rows from row 2 down to the first blank row.
- Read categories and budgets from here. Don't hardcode them in the app.

Travel Budget tab (read-only for the app):
- Travel's budget changes by year. Rows 6 to 15: A Year | B Fixed budget | C Income logged | D Travel budget.
- To get the travel budget for a year, look up that year in column A and read column D. Budgets!C9 holds only the current year's.
- Column D is a formula in the Sheet. The app only reads it and never works out the travel budget itself.

Dashboard, By Month and By Year tabs are formulas for me to view in the browser. The app doesn't touch them.

Changing the Sheet's layout: if a change to the app needs a new column or tab, ask me first and tell me exactly what to add. Formulas on the summary tabs depend on the current column positions.

## Hosting
- The code lives in a public GitHub repository, and the site is published with GitHub Pages.
- The public repository has a fresh history. An older private repository is kept as a backup and is never made public.
- Because the repository is public, nothing private goes in the code: no passcode, no personal data.
- Cache-busting: every HTML page links its CSS and JS files with a version number, like style.css?v=2. All files share one number. Whenever any .css or .js file changes, bump the number by 1 on every link in every HTML page, so my iPhone loads the new files right away.
- Update check (update.js): GitHub Pages lets the phone reuse its saved index.html for 10 minutes. So when the app opens or I come back to it, it downloads index.html fresh, compares the ?v= number on style.css with the running one, and if GitHub's is newer reloads at a new address (./?v=N&r=time). It never reloads while I'm typing an expense, and at most once every 2 minutes so it can't loop. It relies on the ?v= bump above.

## Roadmap (build in this order, one milestone at a time)
1. Backend: Apps Script that adds an expense and reads this month's expenses. Test it from the browser. Also: recurring bills (rent, subscriptions) added automatically from the Recurring tab.
2. Log-expense page, running on my laptop. (The passcode check was added to the backend at the start of this milestone.)
3. Put it online: GitHub repository, GitHub Pages, add to my iPhone home screen.
4. Dashboard page. DONE: new look from design-mockup.html, outbox (instant Save), Dashboard, changing months, instant numbers on open, update check and version label.
5. Category page and Expense list. DONE: screens 2 and 3 of design-mockup.html, going back (house icon and edge swipe), months loaded in the background and kept on the phone, staying on the same page when coming back within 30 minutes. No Apps Script change was needed.
6. Extras: DONE (2026-12-24). Edit and delete expenses: DONE (Edit expense page, delete with Undo, both through the outbox; Apps Script edit and delete actions and the Deleted tab; Refund dropped; quiet offline line). Log income: DONE (Expense | Income switch, Log income screen 5, income through the outbox, Dashboard Income line with "on track for" this month, income list, Edit income and delete with Undo; Apps Script income actions and the Deleted tab's Kind column). App icon: DONE (apple-touch-icon.png for the iPhone home screen, icon-192.png and icon-512.png in manifest.json, icon.svg for the browser tab; iOS only reads the home-screen icon when the app is added, so a new icon means removing and re-adding it). Nicer design (the design pass, in small steps): DONE. Dashboard: DONE (the header row 14 pt lower on every page; the headline "Total spent / $X / $Y / remaining"; the cards "$X / $Y" and "remaining"). House and trash icons: 22 pt, no circle, visible edges 20 pt from the screen edges. Category page: the Dashboard's headline and cards ("Food", "$430 / $600", "$170 remaining"; cards "$172 / $180", "$8 remaining"); the Expense list has the same headline, the rest of it unchanged; the income list keeps its own inset summary. "Recent in [group]" rows on two lines like the Expense list's rows. All two-line rows at least 64 pt tall; on the Expense list and income list, a soft 44 pt fade above the Total line, and a soft 20 pt fade under the line below the headline once the list is scrolled. Amount box (Log expense, Log income, Edit expense, Edit income): DONE. Commas as you type ("$1,000"), no blinking cursor, typing and delete always at the end, no leading zeros, one decimal point ("." or ",") with at most 2 digits, two decimals shown on leaving the box or saving and on opening an Edit page ("$1,000.00"); the Sheet still gets a plain number. "At a glance" on the Dashboard: DONE (4 boxes on the current month; the Rent and Income lines removed; the cash flow box opens the income list).
7. Later: when I pay with Apple Pay, an iPhone Shortcuts automation sends the merchant and amount to the app, which asks me for the category and description.

## Later (not in order; ask me before starting one)
- A cash flow page: how much I can put into Robinhood each month. Tapping the cash flow box in "At a glance" opens it (instead of the income list).
- Search across expenses.
- Tapping Travel (the "Travel left" box, or the Travel line on other months) opens that year's trip list.
- Logging my paycheck automatically with Apps Script once I start work (a scheduled job that adds it to the Income tab, like the recurring bills).

## Design
- design-mockup.html is the design source of truth. The app must match its five screens exactly (sizes, spacing, font sizes, weights, light and dark colors) and follow the design rules at the bottom of that file.

## Privacy
- This is my personal financial data. If the site is hosted somewhere public, the page must ask for a passcode that the Apps Script checks, so nobody with the link can read or add expenses.
- Never put the passcode in code that gets published.
- The passcode is stored in the Apps Script's Project Settings > Script Properties, under the name PASSCODE. The web app is deployed with access "Anyone", so the passcode is the only lock.
- Every request goes to doPost with the passcode in the JSON body (never in the URL). A wrong passcode gets { ok: false, badPasscode: true } and no data. doGet shares nothing.
- Ask me before publishing or deploying anything online.
