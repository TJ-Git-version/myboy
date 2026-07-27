const fs = require('fs');
const path = require('path');
const os = require('os');

const SETTINGS_PATH = path.join(os.homedir(), '.myboy', 'settings.json');

let data = {};
let loaded = false;

function ensureDir() {
  const dir = path.dirname(SETTINGS_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function load() {
  if (loaded) return;
  ensureDir();
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      data = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
    }
  } catch (e) {
    console.error('[myboy] Failed to load settings:', e.message);
    data = {};
  }
  loaded = true;
}

function save() {
  ensureDir();
  try {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error('[myboy] Failed to save settings:', e.message);
  }
}

module.exports = {
  get(key, defaultValue) {
    load();
    return key in data ? data[key] : defaultValue;
  },
  set(key, value) {
    load();
    data[key] = value;
    save();
  },
  getAll() {
    load();
    return { ...data };
  },
  reset() {
    data = {};
    loaded = true;
    save();
  },
};
