import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(async ({ command, isPreview }) => {
  if (command !== 'serve' || isPreview) return {plugins: [react()]};
  const {localApiPlugin, devHost, devPort} = await import('./dev/local-api-plugin.ts');
  return {
    plugins: [react(), localApiPlugin()],
    server: {host: devHost, port: devPort, strictPort: true},
  };
});
