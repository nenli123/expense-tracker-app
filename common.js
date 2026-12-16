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
