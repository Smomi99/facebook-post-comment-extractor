import { defineManifest } from '@crxjs/vite-plugin';

/**
 * Manifest V3 definition.
 *
 * Permissions are intentionally minimal:
 *  - `storage`   : persist configuration and extracted results locally.
 *  - `activeTab` : interact with the tab the user is currently viewing.
 *  - `scripting` : (reserved) allow programmatic injection if needed.
 *
 * Host permissions are limited to Facebook. The extension NEVER reads cookies,
 * credentials or authentication tokens and never contacts any remote server.
 */
export default defineManifest({
  manifest_version: 3,
  name: 'FB Group Extractor',
  version: '1.0.0',
  description:
    'Extract publicly visible Facebook Group posts & comments for research and analytics. 100% local processing.',
  icons: {
    16: 'src/assets/icon16.png',
    48: 'src/assets/icon48.png',
    128: 'src/assets/icon128.png',
  },
  action: {
    default_popup: 'src/popup/popup.html',
    default_title: 'FB Group Extractor',
    default_icon: {
      16: 'src/assets/icon16.png',
      48: 'src/assets/icon48.png',
      128: 'src/assets/icon128.png',
    },
  },
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['https://*.facebook.com/*'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
      all_frames: false,
    },
  ],
  permissions: ['storage', 'activeTab', 'scripting'],
  host_permissions: ['https://*.facebook.com/*'],
});
