import { Capacitor } from "@capacitor/core";
import { MediaSession } from "@capgo/capacitor-media-session";

export type LockScreenHandlers = {
  onPlay: () => void | Promise<void>;
  onPause: () => void | Promise<void>;
  onNext?: () => void | Promise<void>;
  onPrevious?: () => void | Promise<void>;
  onSeekTo?: (positionSec: number) => void | Promise<void>;
};

const isNativeAndroid = () =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

export async function registerLockScreenHandlers(handlers: LockScreenHandlers) {
  if (!isNativeAndroid()) return;

  await MediaSession.setActionHandler({ action: "play" }, async () => {
    await handlers.onPlay();
  });

  await MediaSession.setActionHandler({ action: "pause" }, async () => {
    await handlers.onPause();
  });

  if (handlers.onNext) {
    await MediaSession.setActionHandler({ action: "nexttrack" }, async () => {
      await handlers.onNext!();
    });
  }

  if (handlers.onPrevious) {
    await MediaSession.setActionHandler({ action: "previoustrack" }, async () => {
      await handlers.onPrevious!();
    });
  }

  if (handlers.onSeekTo) {
    await MediaSession.setActionHandler({ action: "seekto" }, async (details) => {
      if (typeof details.seekTime === "number") {
        await handlers.onSeekTo!(details.seekTime);
      }
    });
  }
}

export async function setLockScreenTrack(params: {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  isPlaying: boolean;
  durationSec?: number;
  positionSec?: number;
}) {
  if (!isNativeAndroid()) return;

  await MediaSession.setMetadata({
    title: params.title,
    artist: params.artist,
    album: params.album ?? "Zelix",
    artwork: params.artworkUrl
      ? [{ src: params.artworkUrl, sizes: "512x512", type: "image/jpeg" }]
      : [],
  });

  await MediaSession.setPlaybackState({
    playbackState: params.isPlaying ? "playing" : "paused",
  });

  if (typeof params.durationSec === "number" && params.durationSec > 0) {
    await MediaSession.setPositionState({
      duration: params.durationSec,
      position: Math.max(0, params.positionSec ?? 0),
      playbackRate: params.isPlaying ? 1 : 0,
    });
  }
}

export async function setLockScreenPlaying(
  isPlaying: boolean,
  positionSec?: number,
  durationSec?: number
) {
  if (!isNativeAndroid()) return;

  await MediaSession.setPlaybackState({
    playbackState: isPlaying ? "playing" : "paused",
  });

  if (
    typeof durationSec === "number" &&
    durationSec > 0 &&
    typeof positionSec === "number"
  ) {
    await MediaSession.setPositionState({
      duration: durationSec,
      position: Math.max(0, positionSec),
      playbackRate: isPlaying ? 1 : 0,
    });
  }
}