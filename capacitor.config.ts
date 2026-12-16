import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.zelix.player',
  appName: 'Zelix',
  webDir: 'dist',
  server: {
    // https scheme lets the WebView treat the app as a secure context
    // (MediaSession, WakeLock, File System Access stay available).
    androidScheme: 'https',
  },
  android: {
    // HTML5 audio keeps playing when the activity is backgrounded; the
    // foreground MediaSessionService (capgo plugin) owns the notification
    // and lock-screen controls while the screen is off.
    allowMixedContent: false,
  },
};

export default config;
