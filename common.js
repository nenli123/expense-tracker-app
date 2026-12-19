// Small helpers that every page uses.

function el(id) {
  return document.getElementById(id);
}

// Today as 'yyyy-MM-dd', in this device's time zone.
function todayText() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// '2026-12-16' -> a Date at midnight on that day, in this device's time zone.
function dateFromText(text) {
  const parts = text.split('-').map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

// "Today, Dec 16", "Yesterday, Dec 15", "Mon, Dec 14", or "Dec 14, 2025" for another year.
function dateLabel(text) {
  const date = dateFromText(text);
  const today = dateFromText(todayText());
  // Math.round, because a day with a clock change is 23 or 25 hours long.
  const daysAgo = Math.round((today - date) / 86400000);
  const monthDay = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (daysAgo === 0) return 'Today, ' + monthDay;
  if (daysAgo === 1) return 'Yesterday, ' + monthDay;
  if (daysAgo === -1) return 'Tomorrow, ' + monthDay;
  if (date.getFullYear() !== today.getFullYear()) return monthDay + ', ' + date.getFullYear();
  return date.toLocaleDateString('en-US', { weekday: 'short' }) + ', ' + monthDay;
}

// 1234.5 -> '$1,234.50', -12 -> '−$12.00'
function formatMoney(amount) {
  const text = Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (amount < 0 ? '−$' : '$') + text;
}

// Whole dollars, for the Dashboard: 1388.4 -> '$1,388'
function formatWholeMoney(amount) {
  const text = Math.abs(Math.round(amount)).toLocaleString('en-US');
  return (Math.round(amount) < 0 ? '−$' : '$') + text;
}

// '2026-12-01' -> 'Dec 1'
function shortDate(text) {
  return dateFromText(text).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// '2026-12' -> 'December'
function monthName(month) {
  return dateFromText(month + '-01').toLocaleDateString('en-US', { month: 'long' });
}

// This month as '2026-12'.
function currentMonth() {
  return todayText().slice(0, 7);
}

// Moves a month forward or back: shiftMonth('2026-12', 1) -> '2027-01',
// shiftMonth('2027-01', -1) -> '2026-12'.
function shiftMonth(month, step) {
  const parts = month.split('-').map(Number);
  const total = parts[0] * 12 + (parts[1] - 1) + step; // months since year 0
  const year = Math.floor(total / 12);
  return year + '-' + String(total - year * 12 + 1).padStart(2, '0');
}

// A swipe that starts this close to the left edge of the screen means "go
// back" instead of "change month", like the back swipe in iPhone apps. It's
// the empty margin left of the content (20 pt) plus a little of the content,
// so it's easy to hit with a thumb.
const EDGE_WIDTH = 36;

/**
 * Watches for one-finger swipes sideways across the element:
 * - starting at the left edge and moving right: onBack()
 * - anywhere else: onLeft() (finger moves left) or onRight() (moves right)
 * Any of the three can be null: that swipe then does nothing, except an
 * edge swipe with no onBack, which counts as an ordinary swipe right.
 * Up-and-down movement is left alone, so the page still scrolls, and a
 * mostly-vertical move doesn't count. A month swipe must be quick (a slow
 * drag doesn't count); going back may be slow, since a drag from the very
 * edge can't be meant as anything else.
 */
function onSwipe(element, onLeft, onRight, onBack) {
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let tracking = false;

  element.addEventListener('touchstart', function (event) {
    tracking = event.touches.length === 1;
    if (!tracking) return;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    startTime = Date.now();
  }, { passive: true });

  element.addEventListener('touchend', function (event) {
    if (!tracking) return;
    tracking = false;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) < 60) return;                 // too short
    if (Math.abs(dx) < 2 * Math.abs(dy)) return;   // more up-and-down than sideways
    if (startX <= EDGE_WIDTH && dx > 0 && onBack) {
      onBack();
      return;
    }
    if (Date.now() - startTime > 800) return;      // too slow: a drag, not a swipe
    if (dx < 0) { if (onLeft) onLeft(); }
    else if (onRight) onRight();
  });

  element.addEventListener('touchcancel', function () { tracking = false; });
}

// Makes text from the Sheet safe to put inside HTML, so a name like
// "<b>Fun</b>" shows as typed instead of turning into bold text.
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
