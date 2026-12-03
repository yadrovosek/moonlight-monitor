const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { startTelemetry } = require('./telemetry.cjs');

const icon = path.join(__dirname, 'ui', 'moon.png');
const size = { width: 424, height: 530 };
const defaults = { pinned: true };
let widget;
let tray;
let config = defaults;
let configPath;
let quitting = false;
let stopTelemetry;
let lastSample;
let placementTimer;
let selectedDisplay;

app.setName('Moonlight Monitor');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', show);
  app.on('before-quit', () => {
    quitting = true;
    clearTimeout(placementTimer);
    saveConfig();
    stopTelemetry?.();
  });
  app.whenReady().then(start);
}

function start() {
  configPath = path.join(app.getPath('userData'), 'widget.json');
  try {
    config = { ...defaults, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
  } catch {
    config = { ...defaults };
  }

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  Menu.setApplicationMenu(null);
  widget = new BrowserWindow({
    title: 'Moonlight Monitor',
    ...size, frame: false, resizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: config.pinned, skipTaskbar: true, show: false, backgroundColor: '#171321',
    icon, autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), sandbox: true, backgroundThrottling: false
    }
  });
  widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  widget.webContents.on('will-navigate', event => event.preventDefault());
  widget.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    widget.hide();
  });
  widget.on('moved', () => {
    clearTimeout(placementTimer);
    placementTimer = setTimeout(rememberPosition, 250);
  });
  widget.once('ready-to-show', show);
  screen.on('display-added', updateDisplays);
  screen.on('display-removed', updateDisplays);
  screen.on('display-metrics-changed', updateDisplays);

  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 24 }));
  tray.setToolTip('Moonlight Monitor');
  tray.on('click', () => widget.isVisible() ? widget.hide() : show());
  refreshMenu();

  ipcMain.handle('widget:state', () => state());
  ipcMain.handle('widget:pin', togglePin);
  ipcMain.handle('widget:monitor', nextMonitor);
  ipcMain.handle('widget:hide', () => widget.hide());
  ipcMain.handle('widget:settings', () => refreshMenu().popup({ window: widget }));
  placeOn(preferredDisplay());
  widget.loadFile(path.join(__dirname, 'ui', 'index.html'));
  stopTelemetry = startTelemetry(sample => {
    lastSample = sample;
    if (widget.isVisible()) widget.webContents.send('widget:sample', sample);
  });
}

function state() {
  const displays = screen.getAllDisplays();
  return { pinned: config.pinned, displays: displays.length, sample: lastSample };
}

function refreshMenu() {
  const startup = app.isPackaged ? [{
    label: 'Запускать с Windows',
    type: 'checkbox',
    checked: app.getLoginItemSettings().openAtLogin,
    click: item => {
      app.setLoginItemSettings({ openAtLogin: item.checked });
      refreshMenu();
    }
  }] : [];
  const menu = Menu.buildFromTemplate([
    { label: 'Показать виджет', click: show },
    { label: 'Перенести на другой монитор', enabled: screen.getAllDisplays().length > 1, click: nextMonitor },
    { label: 'Поверх окон', type: 'checkbox', checked: config.pinned, click: togglePin },
    ...startup,
    { type: 'separator' },
    { label: 'Выйти', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
  return menu;
}

function togglePin() {
  config.pinned = !config.pinned;
  widget.setAlwaysOnTop(config.pinned);
  saveConfig();
  refreshMenu();
  widget.webContents.send('widget:state', state());
}

function show() {
  if (!widget || widget.isDestroyed()) return;
  widget.show();
  if (lastSample) widget.webContents.send('widget:sample', lastSample);
}

function preferredDisplay() {
  const primary = screen.getPrimaryDisplay();
  const displays = screen.getAllDisplays();
  return displays.find(display => display.id === config.displayId) ||
    displays.find(display => display.id !== primary.id) || primary;
}

function placeOn(display) {
  const area = display.workArea;
  selectedDisplay = display.id;
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  const stored = config.displayId === display.id && Number.isFinite(config.x) && Number.isFinite(config.y);
  const left = stored ? config.x : area.width - width - 24;
  const top = stored ? config.y : 24;
  widget.setBounds({
    x: area.x + Math.min(Math.max(0, left), area.width - width),
    y: area.y + Math.min(Math.max(0, top), area.height - height),
    width, height
  });
}

function rememberPosition() {
  if (!widget || widget.isDestroyed()) return;
  const bounds = widget.getBounds();
  const display = screen.getDisplayMatching(bounds);
  selectedDisplay = display.id;
  config = { ...config, displayId: display.id, x: bounds.x - display.workArea.x, y: bounds.y - display.workArea.y };
  saveConfig();
}

function nextMonitor() {
  const displays = screen.getAllDisplays();
  if (displays.length < 2) return;
  const index = displays.findIndex(display => display.id === selectedDisplay);
  placeOn(displays[(index + 1) % displays.length]);
  rememberPosition();
  show();
}

function updateDisplays() {
  const display = screen.getAllDisplays().find(item => item.id === selectedDisplay) || preferredDisplay();
  placeOn(display);
  refreshMenu();
  widget.webContents.send('widget:state', state());
}

function saveConfig() {
  if (!configPath) return;
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const temp = configPath + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(config));
    fs.renameSync(temp, configPath);
  } catch (error) {
    console.error('Could not save widget placement', error);
  }
}
