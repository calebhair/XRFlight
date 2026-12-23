import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// WebXR needs a secure context: localhost counts (use `adb reverse`), a LAN IP needs https.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'https' ? [basicSsl()] : [],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
}));
