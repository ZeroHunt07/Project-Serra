const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const http = require('http');

let orbWindow = null;
let workspaceWindow = null;
let tray = null;
let serverProcess = null;
const PORT = process.env.KESTREL_PORT || 3456;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function getRightSidebarBounds(width = 440) {
  const display = screen.getPrimaryDisplay();
  const { x, y, width: sw, height: sh } = display.workArea;
  return {
    x: x + sw - width,
    y: y,
    width: width,
    height: sh,
  };
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      http
        .get(`${url}/api/state`, (res) => {
          res.resume();
          resolve();
        })
        .on('error', () => {
          if (Date.now() - start > timeoutMs) {
            reject(new Error('Timed out waiting for local Kestrel backend'));
          } else {
            setTimeout(check, 250);
          }
        });
    };
    check();
  });
}

function startBackendServer() {
  const rootDir = path.resolve(__dirname, '..');
  const tsxBin = path.join(rootDir, 'node_modules', '.bin', 'tsx');
  const serverEntry = path.join(rootDir, 'server.ts');

  serverProcess = spawn(tsxBin, [serverEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: process.env.KESTREL_DEV === '1' ? 'development' : 'production',
    },
    stdio: 'inherit',
  });
}

function createOrbWindow() {
  const bounds = getRightSidebarBounds(440);
  orbWindow = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: true,
    type: process.platform === 'linux' ? 'utility' : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Grant microphone permission automatically — required for voice capture
  orbWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === 'media' || permission === 'microphone') {
        callback(true);
      } else {
        callback(false);
      }
    }
  );
  orbWindow.webContents.session.setPermissionCheckHandler(
    (_webContents, permission) => {
      return permission === 'media' || permission === 'microphone';
    }
  );

  orbWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  orbWindow.loadURL(`${BASE_URL}/?mode=corner&native=1`);

  orbWindow.on('closed', () => {
    orbWindow = null;
  });
}

function openWorkspaceWindow() {
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    workspaceWindow.show();
    workspaceWindow.focus();
    return;
  }

  workspaceWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    title: 'Serra — Linux Executive Assistant',
    backgroundColor: '#0B0D11',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  workspaceWindow.setMenuBarVisibility(false);
  workspaceWindow.loadURL(BASE_URL);
  workspaceWindow.on('closed', () => {
    workspaceWindow = null;
  });
}

function toggleOrbVisibility() {
  if (!orbWindow || orbWindow.isDestroyed()) {
    createOrbWindow();
    return;
  }
  if (orbWindow.isVisible()) {
    orbWindow.hide();
  } else {
    orbWindow.show();
    orbWindow.focus();
    orbWindow.webContents.send('kestrel:wake');
  }
}

function createTray() {
  // Minimal 16x16 white/sky circle SVG data URL for Linux system tray
  const svgIcon = `
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">
      <circle cx="11" cy="11" r="8" fill="#E2E8F0" stroke="#38BDF8" stroke-width="2"/>
    </svg>`;
  const icon = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svgIcon).toString('base64')}`
  );
  tray = new Tray(icon);
  tray.setToolTip('Serra Executive Assistant (Alt+S / "Hey Serra")');

  const menu = Menu.buildFromTemplate([
    { label: 'Wake / Hide Serra (Alt+S)', click: toggleOrbVisibility },
    { label: 'Open Full Workspace', click: openWorkspaceWindow },
    { type: 'separator' },
    { label: 'Quit Serra', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', toggleOrbVisibility);
}

app.whenReady().then(async () => {
  startBackendServer();
  try {
    await waitForServer(BASE_URL);
  } catch (err) {
    console.error(err);
  }

  createOrbWindow();
  createTray();

  globalShortcut.register('Alt+S', toggleOrbVisibility);
  globalShortcut.register('CommandOrControl+Shift+S', toggleOrbVisibility);
  globalShortcut.register('Alt+Space', toggleOrbVisibility);

  ipcMain.on('kestrel:hide-orb', () => {
    if (orbWindow && !orbWindow.isDestroyed()) orbWindow.hide();
  });

  ipcMain.on('kestrel:wake-orb', () => {
    if (orbWindow && !orbWindow.isDestroyed()) {
      orbWindow.show();
      orbWindow.focus();
    }
  });

  ipcMain.on('kestrel:open-workspace', () => {
    openWorkspaceWindow();
  });

  ipcMain.on('kestrel:set-corner', (_ev, _corner) => {
    if (orbWindow && !orbWindow.isDestroyed()) {
      const bounds = getRightSidebarBounds(440);
      orbWindow.setBounds(bounds);
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (serverProcess) {
    serverProcess.kill('SIGTERM');
  }
});

app.on('window-all-closed', (e) => {
  // Keep running in Linux system tray unless explicitly quit
  e.preventDefault();
});
