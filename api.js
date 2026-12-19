// Talks to the Apps Script backend. Every request carries the passcode.

// The passcode is remembered in this browser (localStorage) after you type it
// once, so you don't have to type it every time. It's never in the code.
const PASSCODE_KEY = 'expenseTracker.passcode';

// Give up on a request after this long. Apps Script can take several seconds
// when it hasn't run for a while, so this is generous.
const REQUEST_TIMEOUT_MS = 45000;

function getPasscode() {
  return localStorage.getItem(PASSCODE_KEY) || '';
}

function savePasscode(passcode) {
  localStorage.setItem(PASSCODE_KEY, passcode);
}

function forgetPasscode() {
  localStorage.removeItem(PASSCODE_KEY);
}

// An error caused by the connection, not by what was sent. Trying again later
// may work, so it has canRetry = true. offline = true when the phone couldn't
// reach the internet at all (not just a slow or odd answer).
function connectionError(message, offline) {
  const error = new Error(message);
  error.canRetry = true;
  if (offline) error.offline = true;
  return error;
}

/**
 * Sends one request to the backend and returns its reply.
 * Example: await callBackend('add', { category: 'Groceries', amount: 12.34 })
 * Throws an Error with a plain message if anything goes wrong:
 * - err.badPasscode = true: the passcode was wrong (and has been forgotten)
 * - err.canRetry = true: a connection problem or a passing problem on Google's
 *   side; trying again later may work (err.offline = true: no internet at all)
 * - neither: the backend said no (for example, an unknown category)
 */
async function callBackend(action, data) {
  const body = Object.assign({}, data, { action: action, passcode: getPasscode() });

  // Stops the request if it takes too long.
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT_MS);

  let result;
  try {
    let response;
    try {
      // No Content-Type header on purpose: the body goes as plain text, which
      // Google accepts from another website without an extra permission check.
      response = await fetch(WEB_APP_URL, { method: 'POST', body: JSON.stringify(body), signal: controller.signal });
    } catch (err) {
      throw controller.signal.aborted
        ? connectionError('The server took too long to answer.')
        : connectionError('Could not reach the server. Check your internet connection.', true);
    }

    try {
      result = await response.json();
    } catch (err) {
      // Usually Google having a moment (it sends an error page instead of an
      // answer). If it never goes away, check WEB_APP_URL in config.js.
      throw connectionError('The server sent back something unexpected.');
    }
  } finally {
    clearTimeout(timer);
  }

  if (result.badPasscode) {
    forgetPasscode();
    const error = new Error('Wrong passcode.');
    error.badPasscode = true;
    throw error;
  }
  if (!result.ok) {
    const error = new Error(result.error || 'Something went wrong.');
    // The backend says whether trying again might work: yes for a problem on
    // Google's side (busy, timed out), no for a mistake in what was sent.
    if (result.retry) error.canRetry = true;
    throw error;
  }
  return result;
}
