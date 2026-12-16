package com.zelix.player;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;

import java.io.File;

/**
 * Zelix native device-audio bridge.
 *
 * Permissions are requested like a regular native music app:
 *  - Android 13+ (API 33+): READ_MEDIA_AUDIO
 *  - Android 12 and below (API <= 32): READ_EXTERNAL_STORAGE
 *    (declared in the manifest with maxSdkVersion="32")
 * The alias is chosen at runtime by SDK level, so the system is only ever
 * asked for the permission that exists on that device.
 *
 * Scanning queries MediaStore across the external volume set (internal
 * storage + SD card), returning metadata + content URIs + album-art URIs
 * + DATE_ADDED for the web layer to persist into IndexedDB.
 */
@CapacitorPlugin(
    name = "ZelixDevice",
    permissions = {
        @Permission(alias = "audioMedia", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "audioStorage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class ZelixDevicePlugin extends Plugin {

    /* ---- Audio focus (interruptions: calls, nav prompts, noisy) ---- */
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;

    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        String state;
        switch (focusChange) {
            case AudioManager.AUDIOFOCUS_LOSS: state = "loss"; break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT: state = "loss-transient"; break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK: state = "duck"; break;
            case AudioManager.AUDIOFOCUS_GAIN: state = "gain"; break;
            default: state = "unknown"; break;
        }
        JSObject data = new JSObject();
        data.put("state", state);
        notifyListeners("audioFocusChange", data);
    };

    private AudioManager audioManager() {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        }
        return audioManager;
    }

    @PluginMethod
    public void requestAudioFocus(PluginCall call) {
        JSObject result = new JSObject();
        try {
            AudioManager am = audioManager();
            if (am == null) {
                result.put("granted", false);
                call.resolve(result);
                return;
            }
            int granted;
            if (Build.VERSION.SDK_INT >= 26) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(focusListener)
                    .setAcceptsDelayedFocusGain(true)
                    .build();
                granted = am.requestAudioFocus(focusRequest);
            } else {
                //noinspection deprecation
                granted = am.requestAudioFocus(focusListener,
                    AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
            result.put("granted", granted == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            result.put("delayed", granted == AudioManager.AUDIOFOCUS_REQUEST_DELAYED);
        } catch (Exception e) {
            result.put("granted", false);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void abandonAudioFocus(PluginCall call) {
        try {
            AudioManager am = audioManager();
            if (am != null) {
                if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) {
                    am.abandonAudioFocusRequest(focusRequest);
                } else {
                    //noinspection deprecation
                    am.abandonAudioFocus(focusListener);
                }
            }
        } catch (Exception ignored) { }
        JSObject result = new JSObject();
        result.put("abandoned", true);
        call.resolve(result);
    }

    private String audioAlias() {
        return Build.VERSION.SDK_INT >= 33 ? "audioMedia" : "audioStorage";
    }

    private String audioPermissionName() {
        return Build.VERSION.SDK_INT >= 33 ? "READ_MEDIA_AUDIO" : "READ_EXTERNAL_STORAGE";
    }

    private String stateString(PermissionState state) {
        if (state == null) return "prompt";
        switch (state) {
            case GRANTED: return "granted";
            case DENIED: return "denied";
            default: return "prompt";
        }
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        result.put("state", stateString(getPermissionState(audioAlias())));
        result.put("permission", audioPermissionName());
        result.put("sdk", Build.VERSION.SDK_INT);
        return result;
    }

    @PluginMethod
    public void checkAudioPermission(PluginCall call) {
        call.resolve(permissionResult());
    }

    @PluginMethod
    public void requestAudioPermission(PluginCall call) {
        if (getPermissionState(audioAlias()) == PermissionState.GRANTED) {
            call.resolve(permissionResult());
            return;
        }
        // Real runtime permission prompt, handled by Capacitor's permission
        // system and answered asynchronously in the callback below.
        requestPermissionForAlias(audioAlias(), call, "audioPermissionCallback");
    }

    @PermissionCallback
    private void audioPermissionCallback(PluginCall call) {
        call.resolve(permissionResult());
    }

    @PluginMethod
    public void scanDeviceAudio(PluginCall call) {
        if (getPermissionState(audioAlias()) != PermissionState.GRANTED) {
            call.reject("Audio permission not granted", "PERMISSION_DENIED");
            return;
        }
        // MediaStore queries can take seconds on large libraries — never
        // run them on the bridge/main thread.
        execute(() -> {
            try {
                JSArray tracks = queryAllAudio();
                JSObject result = new JSObject();
                result.put("tracks", tracks);
                result.put("count", tracks.length());
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Device audio scan failed: " + e.getMessage(), "SCAN_FAILED");
            }
        });
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionName", info.versionName == null ? "1.0.0" : info.versionName);
            result.put("packageName", getContext().getPackageName());
            if (Build.VERSION.SDK_INT >= 28) {
                result.put("versionCode", info.getLongVersionCode());
            } else {
                //noinspection deprecation
                result.put("versionCode", info.versionCode);
            }
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("Version unavailable", "VERSION_FAILED");
        }
    }

    private JSArray queryAllAudio() throws JSONException {
        JSArray tracks = new JSArray();

        Uri collection;
        if (Build.VERSION.SDK_INT >= 29) {
            // Covers every external volume: internal storage AND SD card.
            collection = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL);
        } else {
            collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        }

        String[] projection = new String[] {
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.MIME_TYPE,
            // DATA (absolute file path) is always included: a WebView
            // <audio> element cannot stream a raw content:// URI, but
            // Capacitor.convertFileSrc(filePath) serves the file over the
            // app's local HTTPS server. RELATIVE_PATH is only for folders.
            MediaStore.Audio.Media.DATA,
            Build.VERSION.SDK_INT >= 29
                ? MediaStore.Audio.Media.RELATIVE_PATH
                : MediaStore.Audio.Media.DATA
        };

        String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";
        String sortOrder = MediaStore.Audio.Media.TITLE + " ASC";

        try (Cursor cursor = getContext().getContentResolver()
                .query(collection, projection, selection, null, sortOrder)) {
            if (cursor == null) return tracks;

            int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
            int titleCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
            int artistCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
            int albumCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
            int albumIdCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID);
            int durationCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
            int sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE);
            int dateCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED);
            int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME);
            int mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE);
            int dataCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA);
            int pathCol = cursor.getColumnIndexOrThrow(
                Build.VERSION.SDK_INT >= 29
                    ? MediaStore.Audio.Media.RELATIVE_PATH
                    : MediaStore.Audio.Media.DATA);

            Uri albumArtBase = Uri.parse("content://media/external/audio/albumart");

            while (cursor.moveToNext()) {
                long id = cursor.getLong(idCol);
                String fileName = value(cursor, nameCol);
                JSObject dto = new JSObject();
                dto.put("id", String.valueOf(id));
                dto.put("title", value(cursor, titleCol));
                dto.put("artist", value(cursor, artistCol));
                dto.put("album", value(cursor, albumCol));
                dto.put("fileName", fileName);
                dto.put("format", formatFor(cursor.getString(mimeCol), fileName));
                // MediaStore duration is already milliseconds.
                dto.put("durationMs", cursor.getLong(durationCol));
                dto.put("size", cursor.getLong(sizeCol));
                // DATE_ADDED is seconds since epoch (JS side normalises).
                dto.put("dateAdded", cursor.getLong(dateCol));
                dto.put("folder", folderFor(cursor.getString(pathCol)));
                dto.put("uri", ContentUris.withAppendedId(collection, id).toString());
                // Playable source for the WebView (see projection note).
                String dataPath = value(cursor, dataCol);
                if (!dataPath.isEmpty()) dto.put("path", dataPath);
                long albumId = cursor.getLong(albumIdCol);
                if (albumId > 0) {
                    dto.put("artworkUri",
                        ContentUris.withAppendedId(albumArtBase, albumId).toString());
                }
                tracks.put(dto);
            }
        }
        return tracks;
    }

    private String value(Cursor cursor, int col) {
        String v = col >= 0 ? cursor.getString(col) : null;
        return v == null ? "" : v;
    }

    private String folderFor(String path) {
        if (path == null || path.trim().isEmpty()) return "Device Storage";
        String clean = path.replace('\\', '/');
        if (Build.VERSION.SDK_INT >= 29) {
            // RELATIVE_PATH looks like "Music/", "Download/", "Podcasts/BBC/"
            String trimmed = clean.replaceAll("/+$", "");
            return trimmed.isEmpty() ? "Device Storage" : trimmed;
        }
        // Legacy DATA is an absolute file path — use its parent folder.
        File parent = new File(clean).getParentFile();
        if (parent == null) return "Device Storage";
        String name = parent.getName();
        return name == null || name.isEmpty() ? "Device Storage" : name;
    }

    private String formatFor(String mime, String fileName) {
        if (mime != null) {
            switch (mime) {
                case "audio/mpeg": return "MP3";
                case "audio/flac": case "audio/x-flac": return "FLAC";
                case "audio/wav": case "audio/x-wav": case "audio/wave": return "WAV";
                case "audio/aac": return "AAC";
                case "audio/ogg": return "OGG";
                case "audio/opus": return "OPUS";
                case "audio/mp4": case "audio/x-m4a": return "M4A";
                default: break;
            }
        }
        if (fileName != null) {
            int dot = fileName.lastIndexOf('.');
            if (dot >= 0 && dot < fileName.length() - 1) {
                return fileName.substring(dot + 1).toUpperCase();
            }
        }
        return "AUDIO";
    }
}
