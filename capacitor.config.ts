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
  plugins: {
    MediaSession: {
      // Start the foreground media service with the plugin and keep it
      // alive independent of playback-state edge cases, instead of the
      // default "only during playback" mode whose stop-on-activity-stop
      // path can tear the session down mid-transition on some OEMs.
      foregroundService: 'always',
    },
  },
};

export default config;
