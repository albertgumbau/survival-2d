const { app, BrowserWindow } = require('electron');
const path = require('path');

const devUrl = process.env.VITE_DEV_SERVER_URL;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    // En desarrollo ventana normal maximizada; el juego final arranca en pantalla completa
    fullscreen: !devUrl,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (devUrl) win.maximize();

  // F11 alterna pantalla completa
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });

  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
