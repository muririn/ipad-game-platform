import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({base:'./', publicDir:false,envDir:false,plugins:[react()]});
