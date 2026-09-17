const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');

const isDev = !app.isPackaged;
const rendererDevUrl = process.env.ELECTRON_START_URL || 'http://localhost:5173';
const allowDevTools = process.env.ELECTRON_DEBUG === '1';
let mainWindow;

// Single Instance Lock
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.echos.gestion');
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const appVersion = app.getVersion();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 768,
    title: `Echo Gestion v${appVersion}`,
    icon: iconPath,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: false,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Interdire l'injection ou l'attachement de webviews non autorisées
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  // Autoriser les fenêtres popups pour l'authentification Microsoft & Firebase
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      if (
        !url.includes('login.microsoftonline.com') &&
        !url.includes('echo-gestion-d2fd2.firebaseapp.com') &&
        !url.includes('microsoft.com') &&
        !url.includes('live.com') &&
        !url.includes('microsoftonline.com')
      ) {
        shell.openExternal(url).catch(() => {});
        return { action: 'deny' };
      }
    } else {
      // Rejeter tout protocole non http(s) (file://, javascript:, vbscript:, etc.)
      return { action: 'deny' };
    }

    if (
      url.includes('login.microsoftonline.com') ||
      url.includes('echo-gestion-d2fd2.firebaseapp.com') ||
      url.includes('microsoft.com') ||
      url.includes('live.com') ||
      url.includes('microsoftonline.com')
    ) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          width: 600,
          height: 720,
          center: true,
          icon: iconPath,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
          }
        }
      };
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!mainWindow) return;
    const current = mainWindow.webContents.getURL();
    if (url !== current) {
      event.preventDefault();
    }
  });

  if (isDev) {
    mainWindow.loadURL(rendererDevUrl);
    if (allowDevTools) {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle('get-app-version', () => app.getVersion());

ipcMain.handle('clear-app-cache', async () => {
  if (mainWindow) {
    await mainWindow.webContents.session.clearCache();
    await mainWindow.webContents.session.clearStorageData();
    return { success: true };
  }
  return { success: false };
});

// Handler IPC pour la connexion Microsoft SSO dans Electron
ipcMain.handle('microsoft-login', async () => {
  return new Promise((resolve) => {
    const tenantId = "d64f809a-e0da-4724-abb6-6f2aac3bdef9";
    const clientId = "923f3b0a-2e31-4e6a-b59f-0eac502aaf70";
    const redirectUri = encodeURIComponent("https://echo-gestion-d2fd2.firebaseapp.com/__/auth/handler");
    const authUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize?client_id=${clientId}&response_type=id_token+token&redirect_uri=${redirectUri}&scope=openid+email+profile+User.Read&response_mode=fragment&prompt=select_account`;
    const iconPath = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

    const authWindow = new BrowserWindow({
      width: 600,
      height: 720,
      show: true,
      autoHideMenuBar: true,
      title: "Connexion Microsoft - Echo Gestion",
      icon: iconPath,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true
      }
    });

    authWindow.loadURL(authUrl);

    let resolved = false;

    const handleUrlChange = (newUrl) => {
      if (!newUrl || resolved) return;

      if (newUrl.includes('id_token=') || newUrl.includes('access_token=')) {
        resolved = true;
        const hashIndex = newUrl.indexOf('#');
        const queryIndex = newUrl.indexOf('?');
        const rawParams = hashIndex !== -1 ? newUrl.substring(hashIndex + 1) : (queryIndex !== -1 ? newUrl.substring(queryIndex + 1) : '');
        const params = new URLSearchParams(rawParams);
        const idToken = params.get('id_token');
        const accessToken = params.get('access_token');
        resolve({ idToken, accessToken });
        try { authWindow.close(); } catch {}
      } else if (newUrl.includes('error=') && (newUrl.includes('firebaseapp.com') || newUrl.includes('login.microsoftonline.com'))) {
        resolved = true;
        try {
          const urlObj = new URL(newUrl);
          const errorDesc = urlObj.searchParams.get('error_description') || urlObj.hash || 'Erreur lors de la connexion Microsoft.';
          resolve({ error: errorDesc });
        } catch {
          resolve({ error: 'Erreur lors de la connexion Microsoft.' });
        }
        try { authWindow.close(); } catch {}
      }
    };

    authWindow.webContents.on('will-navigate', (_, url) => handleUrlChange(url));
    authWindow.webContents.on('will-redirect', (_, url) => handleUrlChange(url));
    authWindow.webContents.on('did-redirect-navigation', (_, url) => handleUrlChange(url));
    authWindow.webContents.on('did-navigate', (_, url) => handleUrlChange(url));
    authWindow.webContents.on('did-navigate-in-page', (_, url) => handleUrlChange(url));

    authWindow.on('closed', () => {
      if (!resolved) {
        resolve({ error: 'La fenêtre de connexion Microsoft a été fermée.' });
      }
    });
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
