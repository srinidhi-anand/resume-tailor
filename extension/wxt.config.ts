import { defineConfig } from 'wxt';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_ORIGINS = [
  'https://www.hirist.tech',
  'https://hirist.tech',
  'https://www.hirist.com',
  'https://hirist.com',
  'https://www.instahyre.com',
  'https://instahyre.com',
  'https://www.naukri.com',
  'https://naukri.com',
  'https://www.linkedin.com',
  'https://linkedin.com',
  'https://himalayas.app',
  'https://www.himalayas.app',
  'https://tailor-resume-30a.pages.dev',
];

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  vite: () => ({
    resolve: {
      alias: {
        '@root': path.resolve(dirname, '../src'),
        'pdfjs-dist': path.resolve(dirname, 'node_modules/pdfjs-dist'),
      },
    },
  }),
  manifest: {
    name: 'TailorApply Co-Pilot',
    description: 'Zero-storage AI resume tailoring and job application co-pilot',
    version: '0.2.0',
    permissions: ['storage', 'sidePanel', 'activeTab', 'scripting'],
    action: {
      default_title: 'Open TailorApply Side Panel',
    },
    host_permissions: ALLOWED_ORIGINS.map((origin) => `${origin}/*`),
  },
});
