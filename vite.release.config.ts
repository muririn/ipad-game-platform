import { env } from 'node:process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { productionAuthConfig } from './src/auth/cognito-proof.ts';

export default defineConfig(({command}) => {
  // Vite's debug logger serializes the resolved define map. Fail before adding it.
  if (env.DEBUG) throw new Error('Release-like frontend builds do not allow Vite debug logging');
  if (command !== 'build' || env.NODE_ENV !== 'production') {
    throw new Error('Release-like frontend configuration is for a production build only');
  }
  // Vite 8 also observes this internal dotenv override independently of envPrefix.
  // It must never affect the build or be printed by Vite.
  delete env.VITE_USER_NODE_ENV;

  const origin = env.VITE_GAME_APP_ORIGIN;
  const auth = (() => {
    try {
      if (typeof origin !== 'string') throw new Error();
      return productionAuthConfig(origin, env.VITE_COGNITO_DOMAIN, env.VITE_COGNITO_ISSUER, env.VITE_COGNITO_CLIENT_ID);
    } catch {
      // Do not propagate URL errors: they can contain the supplied input.
      throw new Error('Release-like frontend requires all four valid public auth settings');
    }
  })();

  return {
    plugins: [react()],
    envDir: false,
    envPrefix: [],
    build: {sourcemap:false},
    define: {
      'import.meta.env.VITE_GAME_APP_ORIGIN': JSON.stringify(origin),
      'import.meta.env.VITE_COGNITO_DOMAIN': JSON.stringify(auth.domain),
      'import.meta.env.VITE_COGNITO_ISSUER': JSON.stringify(auth.issuer),
      'import.meta.env.VITE_COGNITO_CLIENT_ID': JSON.stringify(auth.clientId),
    },
  };
});
