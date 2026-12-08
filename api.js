// Talks to the Apps Script backend. Every request carries the passcode.

// The passcode is remembered in this browser (localStorage) after you type it
// once, so you don't have to type it every time. It's never in the code.
const PASSCODE_KEY = 'expenseTracker.passcode';

function getPasscode() {
  return localStorage.getItem(PASSCODE_KEY) || '';
}

function savePasscode(passcode) {
  localStorage.setItem(PASSCODE_KEY, passcode);
}

function forgetPasscode() {
  localStorage.removeItem(PASSCODE_KEY);
}

/**
 * Sends one request to the backend and returns its reply.
 * Example: await callBackend('add', { category: 'Groceries', amount: 12.34 })
 * Throws an Error with a plain message if anything goes wrong. If the passcode
 * was wrong, the error has badPasscode = true and the saved passcode is forgotten.
 */
async function callBackend(action, data) {
  const body = Object.assign({}, data, { action: action, passcode: getPasscode() });

  let response;
  try {
    // No Content-Type header on purpose: the body goes as plain text, which
    // Google accepts from another website without an extra permission check.
    response = await fetch(WEB_APP_URL, { method: 'POST', body: JSON.stringify(body) });
  } catch (err) {
    throw new Error('Could not reach the server. Check your internet connection.');
  }

  let result;
  try {
    result = await response.json();
  } catch (err) {
    throw new Error('The server sent back something unexpected. Check WEB_APP_URL in config.js.');
  }

  if (result.badPasscode) {
    forgetPasscode();
    const error = new Error('Wrong passcode.');
    error.badPasscode = true;
    throw error;
  }
  if (!result.ok) {
    throw new Error(result.error || 'Something went wrong.');
  }
  return result;
}
