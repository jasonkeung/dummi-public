// Local-first settings for the games hub (localStorage, no auth required).

const KEYS = {
  theme: 'jk-games:theme',
};

const THEMES = ['light', 'dark', 'jaycee'];

function load(key) {
  try {
    return JSON.parse(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

function save(key, value) {
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function getTheme() {
  const stored = load(KEYS.theme);
  return THEMES.includes(stored) ? stored : 'light';
}

export function setTheme(theme) {
  const value = THEMES.includes(theme) ? theme : 'light';
  save(KEYS.theme, value);
  return value;
}
