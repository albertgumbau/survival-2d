import { defineConfig } from 'vite';

// base './' para que Electron pueda cargar dist/index.html desde disco
export default defineConfig({
  base: './',
  build: { outDir: 'dist' },
  server: {
    // Permite abrirlo por un túnel de Cloudflare (cloudflared tunnel --url http://localhost:5173)
    allowedHosts: ['.trycloudflare.com'],
    watch: {
      // Archivos temporales de editores de imagen (Paint.NET crea "x.png.0.pdnSave" bloqueado al guardar): si Vite
      // intenta vigilarlos, falla con EBUSY y se cierra el servidor
      ignored: ['**/*.pdnSave', '**/*.tmp', '**/*~'],
    },
  },
});
