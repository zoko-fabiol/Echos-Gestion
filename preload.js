const { contextBridge, ipcRenderer } = require('electron');

// Expose safe APIs to renderer context
contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  clearAppCache: () => ipcRenderer.invoke('clear-app-cache'),
  loginWithMicrosoft: () => ipcRenderer.invoke('microsoft-login')
});
