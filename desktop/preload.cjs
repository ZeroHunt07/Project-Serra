const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kestrelDesktop', {
  isNativeDesktop: true,
  platform: process.platform,
  hideOrb: () => ipcRenderer.send('kestrel:hide-orb'),
  wakeOrb: () => ipcRenderer.send('kestrel:wake-orb'),
  openWorkspace: () => ipcRenderer.send('kestrel:open-workspace'),
  setCorner: (corner) => ipcRenderer.send('kestrel:set-corner', corner),
  onWakeSignal: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('kestrel:wake', listener);
    return () => ipcRenderer.removeListener('kestrel:wake', listener);
  },
});
