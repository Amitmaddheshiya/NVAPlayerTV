import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Dimensions, Easing, Image, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import RNFS from "react-native-fs";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { NativeModules } from "react-native";
import {
  getMediaFiles,
  prefetchMediaItems,
  resolveCachedMediaItems,
  getCacheProgress,
  subscribeCacheProgress,
  setDownloadConcurrencyOverride,
  setActiveCloudPlaybackMedia,
  isMediaCacheEligible,
} from "../services/mediaService";
import { getServer } from "../services/serverService";
import { buildPlaybackResumeKey, getPlaylistAdvanceState } from "./videoPlaybackState";
import SlideRendererBackdrop from "./SlideRendererBackdrop";
import SlideRendererMediaStage from "./SlideRendererMediaStage";
import {
  SOURCE_TYPES,
  areMediaListsEqual,
  buildListSignature,
  buildOrderTemplateHtml,
  buildPdfViewerUrl,
  buildRemoteMediaUri,
  extractYoutubeId,
  findMatchingIndex,
  getMediaContentIdentity,
  getMediaIdentity,
  getMediaStableIdentity,
  isLocalPlayableUri,
  isUsbSourceItem,
  isVideoFile,
  normalizeMediaUri,
  normalizeWebUrl,
  normalizeYoutubeEmbedUrl,
  shouldPreferStreamingForVideo,
} from "./slideRendererUtils";

const LARGE_VIDEO_STREAM_THRESHOLD_BYTES = 300 * 1024 * 1024;
const CLOUD_EMBED_APP_ORIGIN = "https://com.nvaplayer.signage";
let cloudPlaybackPinSequence = 0;
const HOLD_LARGE_VIDEO_UNTIL_CACHED = false;
const VIDEO_PROGRESS_SAVE_INTERVAL_MS = 1000;
const EMPTY_MEDIA_URLS: string[] = [];

function buildCloudYoutubeEmbedUrl(url: string): string {
  const videoId = extractYoutubeId(url);
  if (!videoId) return "";
  const encodedId = encodeURIComponent(videoId);
  const origin = encodeURIComponent(CLOUD_EMBED_APP_ORIGIN);
  return `https://www.youtube.com/embed/${encodedId}?autoplay=1&controls=0&fs=0&iv_load_policy=3&loop=1&playlist=${encodedId}&playsinline=1&rel=0&origin=${origin}`;
}

function buildCloudSocialEmbedHtml(embedUrl: string, aspect: number, fit: "cover" | "contain" = "cover"): string {
  const safeEmbedUrl = embedUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>html,body{position:fixed;inset:0;margin:0;width:100%;height:100%;overflow:hidden;background:#000}iframe{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);border:0;overflow:hidden}</style></head><body><iframe id="embedded-video-player" src="${safeEmbedUrl}" title="Embedded video player" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe><script>const player=document.getElementById('embedded-video-player');function fitPlayer(){const vw=document.documentElement.clientWidth;const vh=document.documentElement.clientHeight;let w=vw;let h=w/${aspect};if('${fit}'==='cover'?h<vh:h>vh){h=vh;w=h*${aspect};}player.style.width=Math.ceil(w)+'px';player.style.height=Math.ceil(h)+'px';}window.addEventListener('resize',fitPlayer);fitPlayer();</script></body></html>`;
}

function getUrlQueryValue(value: string, key: string): string {
  const queryIndex = String(value || "").indexOf("?");
  if (queryIndex < 0) return "";
  const query = String(value).slice(queryIndex + 1).split("#")[0];
  const found = query.split("&").find((part) => part.split("=")[0] === key);
  if (!found) return "";
  try {
    return decodeURIComponent(found.slice(found.indexOf("=") + 1).replace(/\+/g, "%20"));
  } catch {
    return "";
  }
}

function isCacheEligible(item: any) {
  return !!item && isMediaCacheEligible(item);
}

export default function SlideRenderer({
  config,
  sectionIndex,
  mediaVersion,
  playlistSyncAt,
  contentResetVersion,
  sectionTimeline,
  processingMessage,
  processingCount,
  onPlaybackChange,
  onPlaybackError,
  onPlaybackSuccess,
  cloudMode = false,
}: any) {
  const initialWindowSize = Dimensions.get("window");
  const [files, setFiles] = useState<any[]>([]);
  const [index, setIndex] = useState(0);
  const [uri, setUri] = useState("");
  const uriRef = useRef(uri);
  uriRef.current = uri;
  const [videoReloadToken, setVideoReloadToken] = useState(0);
  const [videoBuffering, setVideoBuffering] = useState(false);
  const [videoFrameReady, setVideoFrameReady] = useState(false);
  const [showBufferIndicator, setShowBufferIndicator] = useState(false);
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [textContent, setTextContent] = useState("");
  const [playbackClock, setPlaybackClock] = useState(0);
  const [pdfSlotUrls, setPdfSlotUrls] = useState<{ a: string; b: string }>({ a: "", b: "" });
  const [pdfSlotLoaded, setPdfSlotLoaded] = useState<{ a: boolean; b: boolean }>({ a: false, b: false });
  const [pdfVisibleSlot, setPdfVisibleSlot] = useState<"a" | "b">("a");
  const [pdfReloadToken, setPdfReloadToken] = useState(0);
  const [cacheProgress, setCacheProgress] = useState(0);
  const [cacheProgressByPath, setCacheProgressByPath] = useState<Record<string, number>>({});
  const [imageSlotUrls, setImageSlotUrls] = useState<{ a: string; b: string }>({ a: "", b: "" });
  const [imageSlotLoaded, setImageSlotLoaded] = useState<{ a: boolean; b: boolean }>({
    a: false,
    b: false,
  });
  const [imageVisibleSlot, setImageVisibleSlot] = useState<"a" | "b">("a");
  const [cloudImageLoadedUri, setCloudImageLoadedUri] = useState("");
  const [forceLocalRestart, setForceLocalRestart] = useState(false);
  const [templateIndex, setTemplateIndex] = useState(0);
  const [resumePositionMs, setResumePositionMs] = useState(0);
  const [transitionBackdrop, setTransitionBackdrop] = useState<any | null>(null);
  const [containerLayout, setContainerLayout] = useState({
    width: Math.max(1, Math.round(initialWindowSize.width)),
    height: Math.max(1, Math.round(initialWindowSize.height)),
  });
  const [playlistRestoreReady, setPlaylistRestoreReady] = useState(false);
  const server = getServer();

  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const backdropTranslateX = useRef(new Animated.Value(0)).current;
  const backdropTranslateY = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.95)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const rotateY = useRef(new Animated.Value(0)).current;
  const livePulse = useRef(new Animated.Value(1)).current;
  const videoFade = useRef(new Animated.Value(1)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slideDeadlineRef = useRef(0);
  const pausedSlideRemainingMsRef = useRef<number | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filesRef = useRef<any[]>([]);
  const indexRef = useRef(0);
  const pinnedMediaUriRef = useRef<{ identity: string; uri: string } | null>(null);
  const pinnedContentIdentityRef = useRef<string>("");
  const lastGoodUriByIdentityRef = useRef<Record<string, string>>({});
  const lastGoodAnyUriRef = useRef<string>("");
  const pdfSlotUrlsRef = useRef({ a: "", b: "" });
  const isMountedRef = useRef(true);
  const emptyFetchCountRef = useRef(0);
  const videoRetryCountRef = useRef(0);
  const pdfPendingSlotRef = useRef<"a" | "b" | null>(null);
  const pdfPendingUrlRef = useRef("");
  const pdfDesiredSlotRef = useRef<"a" | "b">("a");
  const pdfRetryCountRef = useRef(0);
  const pendingLocalSwitchRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoTransientErrorRef = useRef<Record<string, number>>({});
  const badMediaRef = useRef<Record<string, number>>({});
  const durationByIdentityRef = useRef<Record<string, number>>({});
  const videoProgressRef = useRef({ positionMs: 0, durationMs: 0 });
  const lastStableVideoProgressRef = useRef<Record<string, number>>({});
  const lastVideoRecoveryAtRef = useRef<Record<string, number>>({});
  const lastProgressPersistAtRef = useRef(0);
  const lastObservedVideoPositionRef = useRef(0);
  const lastObservedVideoProgressAtRef = useRef(0);
  const cloudVideoStallCountRef = useRef<Record<string, number>>({});
  const skipLoopGuardRef = useRef(0);
  const readyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoReadyRef = useRef(false);
  const lastRestoreSignatureRef = useRef<string>("");
  const lastAnimatedVideoIdentityRef = useRef<string>("");
  const imageDesiredSlotRef = useRef<"a" | "b">("a");
  const cachePathSetRef = useRef<Set<string>>(new Set());
  const cacheRefreshDoneRef = useRef<Set<string>>(new Set());
  const listPrefetchKeyRef = useRef<string>("");
  const lastIndexChangeAtRef = useRef(Date.now());
  const videoGateLoopRef = useRef(0);
  const prefetchKeyRef = useRef<string>("");
  const resumeRestoreAllowedRef = useRef(true);
  const transitionBackdropTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRenderSnapshotRef = useRef<any | null>(null);
  const pendingAdvanceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Invalidates callbacks created for an older playlist/item. This prevents a
  // delayed timer from advancing the newly-applied CMS/USB playlist.
  const playbackTimerGenerationRef = useRef(0);
  const goNextRef = useRef<() => void>(() => undefined);
  const scheduleRetryLoadRef = useRef<() => void>(() => undefined);
  const handleRenderErrorRef = useRef<() => void>(() => undefined);
  const isNextImageReadyRef = useRef<() => boolean>(() => false);
  const onPlaybackErrorRef = useRef(onPlaybackError);
  onPlaybackErrorRef.current = onPlaybackError;
  const onPlaybackSuccessRef = useRef(onPlaybackSuccess);
  onPlaybackSuccessRef.current = onPlaybackSuccess;
  const cloudOkReportedRef = useRef<Set<string>>(new Set());
  const lastVideoAdvanceIdentityRef = useRef<string>("");
  const lastCloudAdvanceTokenRef = useRef<string>("");
  const lastCloudAdvanceIndexRef = useRef(0);
  const EMPTY_FETCH_CLEAR_THRESHOLD = 8;
  const MAX_SINGLE_VIDEO_RETRY = 3;
  const MAX_TRANSIENT_VIDEO_RETRY = 2;
  const MAX_BAD_MEDIA_RETRY = 3;
  const VIDEO_READY_TIMEOUT_MS = 20000;
  const MAX_PDF_RETRY = 3;
  const durationStoreKey = `playback:durations:section:${sectionIndex}`;
  const lastSectionStateKey = `playback:last:section:${sectionIndex}`;

  const getPlaybackResumeKey = useCallback(
    (item: any) => buildPlaybackResumeKey(sectionIndex, getMediaContentIdentity(item)),
    [sectionIndex]
  );

  const persistDurationMap = async () => {
    try {
      await AsyncStorage.setItem(durationStoreKey, JSON.stringify(durationByIdentityRef.current));
    } catch {
      // ignore persistence errors
    }
  };

  const clearSavedPlaybackPosition = async (item: any) => {
    if (!item) return;
    try {
      await AsyncStorage.removeItem(getPlaybackResumeKey(item));
    } catch {
      // ignore cleanup errors
    }
  };

  const clearAllSavedVideoPositions = useCallback(async (list: any[]) => {
    if (!Array.isArray(list) || !list.length) return;
    try {
      await Promise.allSettled(
        list
          .filter((item) => !!item && isVideoFile(item))
          .map((item) => AsyncStorage.removeItem(getPlaybackResumeKey(item)))
      );
    } catch {
      // ignore cleanup errors
    }
  }, [getPlaybackResumeKey]);

  const clearSectionPlaybackState = useCallback(async () => {
    try {
      await AsyncStorage.removeItem(lastSectionStateKey);
    } catch {
      // ignore cleanup errors
    }
  }, [lastSectionStateKey]);

  const savePlaybackProgress = async (item: any, positionMs: number, durationMs: number) => {
    if (!item || !isVideoFile(item)) return;
    const safePosition = Math.max(0, Math.round(positionMs || 0));
    const safeDuration = Math.max(0, Math.round(durationMs || 0));
    const now = Date.now();
    if (now - lastProgressPersistAtRef.current < VIDEO_PROGRESS_SAVE_INTERVAL_MS) return;
    lastProgressPersistAtRef.current = now;
    try {
      if (safeDuration > 1000) {
        const identity = getMediaContentIdentity(item);
        if (durationByIdentityRef.current[identity] !== safeDuration) {
          durationByIdentityRef.current = {
            ...durationByIdentityRef.current,
            [identity]: safeDuration,
          };
          await persistDurationMap();
        }
      }
      const nearEnd =
        safeDuration > 3000 && safePosition >= Math.max(0, safeDuration - 1500);
      if (nearEnd || safePosition <= 0) {
        await clearSavedPlaybackPosition(item);
        return;
      }
      await AsyncStorage.setItem(
        getPlaybackResumeKey(item),
        JSON.stringify({
          positionMs: safePosition,
          durationMs: safeDuration,
          updatedAt: new Date().toISOString(),
        })
      );
    } catch {
      // ignore persistence errors
    }
  };

  const prepareVideoReloadFromCurrentPosition = () => {
    const currentPosition = Math.max(0, Math.round(videoProgressRef.current.positionMs || 0));
    if (currentPosition > 0) {
      resumeRestoreAllowedRef.current = false;
      setResumePositionMs(currentPosition);
    }
  };

  const recoverUnexpectedVideoRestart = (item: any, fallbackPositionMs: number) => {
    const safePosition = Math.max(0, Math.round(fallbackPositionMs || 0));
    if (!item || safePosition <= 0) return false;
    const identity = getMediaStableIdentity(item);
    const now = Date.now();
    const lastRecoveryAt = Number(lastVideoRecoveryAtRef.current[identity] || 0);
    if (now - lastRecoveryAt < 2500) return false;
    lastVideoRecoveryAtRef.current[identity] = now;
    resumeRestoreAllowedRef.current = false;
    setResumePositionMs(safePosition);
    videoProgressRef.current = {
      ...videoProgressRef.current,
      positionMs: safePosition,
    };
    return true;
  };

  const queuePlaylistAdvance = (item: any) => {
    if (!item || filesRef.current.length <= 1) return;
    const activeItem = filesRef.current[indexRef.current];
    const itemIdentity = getMediaStableIdentity(item);
    if (!activeItem || getMediaStableIdentity(activeItem) !== itemIdentity) return;
    const queuedIndex = indexRef.current;
    const token = `${itemIdentity}|${queuedIndex}`;
    if (!token || lastVideoAdvanceIdentityRef.current === token) return;
    lastVideoAdvanceIdentityRef.current = token;
    if (pendingAdvanceRef.current) {
      clearTimeout(pendingAdvanceRef.current);
    }
    pendingAdvanceRef.current = setTimeout(() => {
      pendingAdvanceRef.current = null;
      if (!isMountedRef.current) return;
      const stillActive = filesRef.current[indexRef.current];
      if (
        indexRef.current !== queuedIndex ||
        getMediaStableIdentity(stillActive) !== itemIdentity
      ) return;
      goNext();
    }, 80);
  };

  const sectionConfig = config?.sections?.[sectionIndex] || {};
  const currentFile = files[index] || null;
  const sourceType = sectionConfig?.contentType || sectionConfig?.sourceType || SOURCE_TYPES.multimedia;
  const sourceUrl = sectionConfig?.webUrl || sectionConfig?.youtubeUrl || sectionConfig?.sourceUrl || "";
  const sectionMediaUrls = Array.isArray(sectionConfig?.mediaUrls) ? sectionConfig.mediaUrls : EMPTY_MEDIA_URLS;
  const sectionMediaItems = sectionConfig?.mediaItems;
  const playlistNames = Array.isArray(sectionConfig?.playlistNames) ? sectionConfig.playlistNames : undefined;
  const sectionMediaUrlsKey = JSON.stringify(sectionMediaUrls);
  const playlistNamesKey = JSON.stringify(playlistNames || []);
  const sectionMediaItemsKey = JSON.stringify(sectionMediaItems || []);
  // Preserve the old content-based effect keys without restarting playback
  // when a parent recreates equivalent config arrays on an unrelated render.
  const mediaUrlsForLoad = useMemo<string[]>(() => JSON.parse(sectionMediaUrlsKey), [sectionMediaUrlsKey]);
  const mediaItemsForLoad = useMemo<any[]>(() => JSON.parse(sectionMediaItemsKey), [sectionMediaItemsKey]);
  const playlistNamesForLoad = useMemo<string[] | undefined>(() => {
    const names = JSON.parse(playlistNamesKey) as string[];
    return names.length ? names : undefined;
  }, [playlistNamesKey]);
  const sectionSlideDuration = config?.sections?.[sectionIndex]?.slideDuration;
  const globalSlideDuration = config?.slideDuration;
  const getSlideDurationMs = useCallback(
    () => Math.max(1, Number(sectionSlideDuration || globalSlideDuration || 5)) * 1000,
    [sectionSlideDuration, globalSlideDuration]
  );
  const cacheEligibleFiles = files.filter(isCacheEligible);
  const cacheEligibleTotal = cacheEligibleFiles.length;
  const cachedCount = cacheEligibleFiles.reduce((count, entry) => {
    const pathKey = String(entry?.url || "");
    const progress = pathKey ? Number(cacheProgressByPath[pathKey] || 0) : 0;
    const hasLocalPath = !!String(entry?.localPath || "").trim();
    const hasLocalUri = isLocalPlayableUri(String(entry?.remoteUrl || ""));
    return hasLocalPath || hasLocalUri || progress >= 100 ? count + 1 : count;
  }, 0);
  const isListFullyCached = cacheEligibleTotal > 0 && cachedCount >= cacheEligibleTotal;
  const getEstimatedItemDurationMs = useCallback((item: any, fallbackSlideMs: number) => {
    if (!item) return 0;
    if (isVideoFile(item)) {
      const identity = getMediaContentIdentity(item);
      const knownDuration = Number(durationByIdentityRef.current[identity] || 0);
      if (knownDuration > 0) return knownDuration;
      if (
        currentFile &&
        identity === getMediaContentIdentity(currentFile) &&
        videoProgressRef.current.durationMs > 0
      ) {
        return Math.round(videoProgressRef.current.durationMs);
      }
    }
    return fallbackSlideMs;
  }, [currentFile]);
  const sourceTemplates = Array.isArray(sectionConfig?.sourceTemplates)
    ? sectionConfig.sourceTemplates
    : sectionConfig?.sourceTemplate
    ? [sectionConfig.sourceTemplate]
    : [];
  const sourceTemplate = sourceTemplates[templateIndex % Math.max(1, sourceTemplates.length)] || null;
  const sectionResizeMode = sectionConfig?.usbFitMode || "stretch";
  // Per-section audio controls were removed from CMS because some TV builds
  // restart their player after an audio-only config save. Old saved values are
  // deliberately ignored so previously-muted sections recover normal audio.
  const sectionVideoVolume = 1;
  const sectionVideoMuted = false;
  const playerPaused = config?.__playerPaused === true;
  const playerPausedRef = useRef(playerPaused);
  playerPausedRef.current = playerPaused;
  const isMultiPaneLayout = config?.layout === "split" || config?.layout === "grid";
  const mediaRotateLayerStyle = styles.fillLayer;

  if (cloudMode) {
    console.log(`[Cloud SlideRenderer] section=${sectionIndex + 1} layout=${config?.layout || "fullscreen"} media=${sectionMediaUrls.length}`);
  } else {
    console.log(`=== SlideRenderer DEBUG ===`);
    console.log(`sectionIndex: ${sectionIndex}`);
    console.log(`layout: ${config?.layout}`);
    console.log(`isMultiPaneLayout: ${isMultiPaneLayout}`);
    console.log(`config.sections length: ${config?.sections?.length || 0}`);
    console.log(`sectionConfig:`, sectionConfig);
    console.log(`sectionMediaUrls:`, sectionMediaUrls);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(durationStoreKey);
        if (cancelled || !raw) return;
        const parsed = JSON.parse(String(raw || "{}"));
        if (parsed && typeof parsed === "object") {
          durationByIdentityRef.current = parsed;
        }
      } catch {
        // ignore restore errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [durationStoreKey]);

  useEffect(() => {
    if (files.length && (index < 0 || index >= files.length)) {
      setIndex(0);
      return;
    }
    filesRef.current = files;
    indexRef.current = index;
    if (lastCloudAdvanceIndexRef.current !== index) {
      lastCloudAdvanceIndexRef.current = index;
      lastCloudAdvanceTokenRef.current = "";
    }
    setForceLocalRestart(false);
    lastIndexChangeAtRef.current = Date.now();
    videoGateLoopRef.current = 0;
    lastVideoAdvanceIdentityRef.current = "";
    if (pendingAdvanceRef.current) {
      clearTimeout(pendingAdvanceRef.current);
      pendingAdvanceRef.current = null;
    }
    const activeFile = files[index];
    if (activeFile && isVideoFile(activeFile)) {
      const identity = getMediaStableIdentity(activeFile);
      if (identity && !lastStableVideoProgressRef.current[identity]) {
        lastStableVideoProgressRef.current[identity] = 0;
      }
      if (cloudMode) {
        lastObservedVideoPositionRef.current = 0;
        lastObservedVideoProgressAtRef.current = Date.now();
      }
    }
  }, [files, index, cloudMode]);

  useEffect(() => {
    if (!files.length) return;
    const allowed = new Set(files.map((item) => getMediaStableIdentity(item)));
    const nextBad: Record<string, number> = {};
    for (const key of Object.keys(badMediaRef.current)) {
      if (allowed.has(key)) nextBad[key] = badMediaRef.current[key];
    }
    badMediaRef.current = nextBad;
  }, [files]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const signature = buildListSignature(files);
    if (lastRestoreSignatureRef.current === signature) return;
    lastRestoreSignatureRef.current = signature;
    resumeRestoreAllowedRef.current = false;
    setPlaylistRestoreReady(false);
    const key = lastSectionStateKey;

    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (!raw || cancelled) return;
        const saved = JSON.parse(String(raw || "{}"));
        const savedSignature = String(saved?.signature || "");
        if (!savedSignature || savedSignature !== signature) {
          await clearSectionPlaybackState();
          await clearAllSavedVideoPositions(files);
          return;
        }
        resumeRestoreAllowedRef.current = true;
        const savedIdentity = String(saved?.identity || "");
        const savedIndex = Number(saved?.index || 0);
        if (savedIdentity) {
          const match = files.findIndex(
            (item) => getMediaStableIdentity(item) === savedIdentity
          );
          if (match >= 0) {
            setIndex(match);
            return;
          }
        }
        if (Number.isFinite(savedIndex) && savedIndex >= 0 && savedIndex < files.length) {
          setIndex(savedIndex);
        }
      } catch {
        // ignore restore errors
      } finally {
        if (!cancelled) {
          setPlaylistRestoreReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [files, sourceType, sectionIndex, lastSectionStateKey, clearSectionPlaybackState, clearAllSavedVideoPositions]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const current = files[index];
    if (!current) return;
    const key = lastSectionStateKey;
    const payload = {
      identity: getMediaStableIdentity(current),
      signature: buildListSignature(files),
      index,
      updatedAt: new Date().toISOString(),
    };
    AsyncStorage.setItem(key, JSON.stringify(payload)).catch(() => {
      // ignore save errors
    });
  }, [files, index, sourceType, sectionIndex, lastSectionStateKey]);

  useEffect(() => {
    pdfSlotUrlsRef.current = pdfSlotUrls;
  }, [pdfSlotUrls]);

  const imageSlotUrlsRef = useRef({ a: "", b: "" });
  const failedCloudImageUrisRef = useRef<Set<string>>(new Set());
  const cloudPlaybackPinOwnerRef = useRef("");
  if (!cloudPlaybackPinOwnerRef.current) {
    cloudPlaybackPinOwnerRef.current = `cloud-section-${sectionIndex}-${++cloudPlaybackPinSequence}`;
  }
  useEffect(() => {
    imageSlotUrlsRef.current = imageSlotUrls;
  }, [imageSlotUrls]);

  useEffect(() => {
    if (!cloudMode) return;
    const activeUrl = files[index]?.url;
    setActiveCloudPlaybackMedia(cloudPlaybackPinOwnerRef.current, activeUrl);
    return () => setActiveCloudPlaybackMedia(cloudPlaybackPinOwnerRef.current, "");
  }, [cloudMode, files, index]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    if (files.length < 2) return;
    const current = files[index];
    if (!current) return;
    const identity = getMediaStableIdentity(current);
    if ((badMediaRef.current[identity] || 0) < MAX_BAD_MEDIA_RETRY) {
      skipLoopGuardRef.current = 0;
      return;
    }
    skipLoopGuardRef.current += 1;
    if (skipLoopGuardRef.current >= files.length) return;
    setTimeout(() => {
      if (!isMountedRef.current) return;
      goNextRef.current();
    }, 0);
  }, [files, index, sourceType]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (pendingLocalSwitchRef.current) clearTimeout(pendingLocalSwitchRef.current);
      if (readyTimeoutRef.current) clearTimeout(readyTimeoutRef.current);
      if (transitionBackdropTimerRef.current) clearTimeout(transitionBackdropTimerRef.current);
      if (pendingAdvanceRef.current) clearTimeout(pendingAdvanceRef.current);
    };
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(livePulse, {
          toValue: 0.2,
          duration: 700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(livePulse, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [livePulse]);

  const scheduleRetryLoad = () => {
    // Cloud sections resolve their playlist from section mediaUrls via
    // resolveCachedMediaItems; getMediaFiles would read the global
    // 'cloud-config' playbackOverride (base + all schedule profiles) and
    // corrupt the per-section playlist. Retry is LAN-only.
    if (cloudMode) return;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(async () => {
      if (!isMountedRef.current) return;
      try {
        const list = await getMediaFiles(sectionIndex, playlistNames);
        if (!isMountedRef.current) return;
        if (Array.isArray(list) && list.length) {
          setFiles((prev) => (areMediaListsEqual(prev, list) ? prev : list));
          setIndex(findMatchingIndex(list, filesRef.current[indexRef.current], indexRef.current));
        }
      } catch {
        // A transient media lookup failure is retried on the next cycle.
      }
    }, 4000);
  };
  scheduleRetryLoadRef.current = scheduleRetryLoad;

  const handleRenderError = () => {
    const activeFile = files[index];
    const isActiveVideo = isVideoFile(activeFile);
    const errorKey = getMediaStableIdentity(activeFile);

    console.log("Media render error", {
      sectionIndex,
      name: activeFile?.name || activeFile?.originalName || "",
      uri: cloudMode ? uri.replace(/([?&]deviceToken=)[^&]*/i, "$1[redacted]") : uri,
    });

    if (isActiveVideo && errorKey) {
      const currentCount = videoTransientErrorRef.current[errorKey] || 0;
      if (currentCount < MAX_TRANSIENT_VIDEO_RETRY) {
        videoTransientErrorRef.current[errorKey] = currentCount + 1;
        prepareVideoReloadFromCurrentPosition();
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setVideoReloadToken((prev) => prev + 1);
        }, 600 + currentCount * 400);
        return;
      }
      const badCount = (badMediaRef.current[errorKey] || 0) + 1;
      badMediaRef.current[errorKey] = badCount;
      if (badCount >= MAX_BAD_MEDIA_RETRY && files.length > 1) {
        goNext();
        return;
      }
    }

    if (
      isActiveVideo &&
      !cloudMode &&
      isLocalPlayableUri(uri) &&
      !isUsbSourceItem(activeFile) &&
      server &&
      activeFile?.url
    ) {
      prepareVideoReloadFromCurrentPosition();
      setUri(/^https?:\/\//i.test(activeFile.url) ? normalizeMediaUri(activeFile.url) : buildRemoteMediaUri(server, activeFile.url, activeFile?.mtimeMs || mediaVersion));
      setVideoReloadToken((prev) => prev + 1);
      return;
    }

    // Grid videos can take longer for the TV decoder to become available.
    // Recreate the same TextureView player instead of switching to a SurfaceView,
    // which can produce a green/black overlay when several sections are composed.
    if (isActiveVideo && isMultiPaneLayout) {
      prepareVideoReloadFromCurrentPosition();
      setTimeout(() => {
        if (!isMountedRef.current) return;
        setVideoReloadToken((prev) => prev + 1);
      }, 1200);
      return;
    }

    if (isActiveVideo && files.length === 1) {
    if (videoRetryCountRef.current < MAX_SINGLE_VIDEO_RETRY) {
      videoRetryCountRef.current += 1;
      prepareVideoReloadFromCurrentPosition();
      setTimeout(() => {
        if (!isMountedRef.current) return;
        setVideoReloadToken((prev) => prev + 1);
      }, 900);
      return;
    }
    videoRetryCountRef.current = 0;
    }

    videoRetryCountRef.current = 0;
    if (typeof onPlaybackError === "function") {
      onPlaybackError({
        section: sectionIndex + 1,
        name: activeFile?.name || activeFile?.originalName || "",
        mediaType: activeFile?.type || "",
        uri,
        viewType: "texture",
        message: "Media could not be played",
      });
    }
    if (files.length > 1) {
      goNext();
      return;
    }
    scheduleRetryLoad();
  };
  handleRenderErrorRef.current = handleRenderError;

  const handlePdfError = () => {
    if (pdfRetryCountRef.current < MAX_PDF_RETRY) {
      pdfRetryCountRef.current += 1;
      setTimeout(() => {
        if (!isMountedRef.current) return;
        setPdfReloadToken((prev) => prev + 1);
      }, 1200 * pdfRetryCountRef.current);
      return;
    }

    if (typeof onPlaybackError === "function") {
      onPlaybackError({
        section: sectionIndex + 1,
        name: files[index]?.name || files[index]?.originalName || "",
        mediaType: "pdf",
        message: "PDF could not be displayed",
      });
    }
    scheduleRetryLoad();
  };

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) {
      setFiles([]);
      setIndex(0);
      if (sourceType === SOURCE_TYPES.web) {
        setUri(normalizeWebUrl(sourceUrl));
      } else if (sourceType === SOURCE_TYPES.youtube) {
        setUri(cloudMode ? buildCloudYoutubeEmbedUrl(sourceUrl) : normalizeYoutubeEmbedUrl(sourceUrl));
      } else if (sourceType === SOURCE_TYPES.template) {
        setUri("template://order-board");
      } else {
        setUri("");
      }
      return;
    }

    // Load media even when server is "" – getMediaFiles falls back to cached list.
    let cancelled = false;
    const load = async () => {
      try {
        let list: any[] = [];

        // Cloud configuration is the authoritative per-section playlist for
        // every layout, including fullscreen. Reading fullscreen through the
        // global legacy override allowed a later cache/runtime refresh to
        // replace a two-item Cloud playlist with a partial list. LAN retains
        // its existing fullscreen media service behavior. LAN sections never
        // carry mediaUrls (they use playlistNames + the section media list),
        // so a LAN multi-pane section without mediaUrls must fall through to
        // getMediaFiles instead of rendering an empty playlist.
        if (cloudMode || (isMultiPaneLayout && mediaUrlsForLoad.length > 0)) {
          if (mediaUrlsForLoad.length > 0) {
            list = mediaUrlsForLoad.map((url: string) => {
              const metadata = Array.isArray(mediaItemsForLoad)
                ? mediaItemsForLoad.find((item: any) => String(item?.url || '').split('?')[0] === String(url).split('?')[0])
                : null;
              const videoExtension = String(metadata?.originalName || metadata?.name || url)
                .split('?')[0]
                .match(/\.(mp4|m4v|mov|mkv|webm|avi|3gp|mpg|mpeg)$/i)?.[1]?.toLowerCase();
              return {
                ...metadata,
                url,
                // NativeVideoPlayer and React Native Image cannot rely on the
                // API client's Authorization header. Keep the short-lived,
                // device-scoped playback URL produced by App.tsx.
                remoteUrl: metadata?.streamUrl || url,
                name: metadata?.name || url.split('/').pop() || url,
                originalName: metadata?.originalName || url.split('/').pop() || url,
                // Some TV browsers upload AVI/MKV/3GP with an octet-stream MIME.
                // In Cloud mode the filename extension is the reliable hint.
                type: videoExtension ? `video/${videoExtension}` : metadata?.type || (url.match(/\.(mp4|m4v|mov|mkv|webm|avi|3gp|mpg|mpeg)(\?|$)/i) ? 'video/mp4' :
                      url.match(/\.(jpg|jpeg|png|gif|bmp|webp)(\?|$)/i) ? 'image' : 'unknown'),
                section: sectionIndex + 1,
              };
            });
            console.log(`SlideRenderer section ${sectionIndex + 1}: Using section.mediaUrls, count:`, list.length);
            if (cloudMode) {
              const cloudItems = list;
              list = await resolveCachedMediaItems(cloudItems);
              if (cancelled || !isMountedRef.current) return;
              if (cloudItems.some((item: any, playlistIndex: number) => item.remoteUrl === list[playlistIndex]?.remoteUrl)) {
                prefetchMediaItems(cloudItems).then(async () => {
                  const cachedItems = await resolveCachedMediaItems(cloudItems);
                  if (cancelled || !isMountedRef.current) return;
                  setFiles((prev) => {
                    if (!Array.isArray(prev) || prev.length !== cloudItems.length || prev.some((item, i) => item?.url !== cloudItems[i]?.url)) return prev;
                    const playbackChanged = cachedItems.some((item, i) => item?.localPath !== prev[i]?.localPath || item?.remoteUrl !== prev[i]?.remoteUrl);
                    return playbackChanged ? cachedItems : prev;
                  });
                }).catch(() => undefined);
              }
            }
          } else {
            // No media configured for this section
            console.log(`SlideRenderer section ${sectionIndex + 1}: No mediaUrls configured`);
            list = [];
            if (cloudMode) {
              // An explicit empty cloud section is a real saved state. Clear it
              // immediately instead of retaining media from the prior config.
              emptyFetchCountRef.current = 0;
              setFiles([]);
              setIndex(0);
              return;
            }
          }
        } else {
          // Fullscreen layout: use legacy getMediaFiles behavior
          list = await getMediaFiles(sectionIndex, playlistNamesForLoad);
        }

        if (cancelled || !isMountedRef.current) return;
        if (Array.isArray(list) && list.length > 0) {
          emptyFetchCountRef.current = 0;
          const previousPlaylist = filesRef.current.map((item) => String(item?.url || '').split('?')[0]);
          const nextPlaylist = list.map((item) => String(item?.url || '').split('?')[0]);
          const cloudPlaylistChanged = cloudMode && previousPlaylist.length > 0 &&
            (previousPlaylist.length !== nextPlaylist.length || previousPlaylist.some((url, i) => url !== nextPlaylist[i]));
          setFiles((prev) => (areMediaListsEqual(prev, list) ? prev : list));
          // A newly saved order always starts at item 1. Preserve the active
          // index only for cache refreshes or config edits that kept the same
          // ordered URLs, so background cache completion cannot jump playback.
          setIndex(cloudPlaylistChanged ? 0 : findMatchingIndex(list, filesRef.current[indexRef.current], indexRef.current));
          return;
        }

        if (cloudMode) {
          // An empty Cloud override is an explicit saved configuration, such
          // as the Clear action. Fullscreen previously retained its old list
          // while the cache was removed, leaving a stale native video surface
          // black. Clear state immediately so the empty section renders.
          emptyFetchCountRef.current = 0;
          pinnedMediaUriRef.current = null;
          pinnedContentIdentityRef.current = "";
          lastGoodUriByIdentityRef.current = {};
          lastGoodAnyUriRef.current = "";
          if (pendingAdvanceRef.current) {
            clearTimeout(pendingAdvanceRef.current);
            pendingAdvanceRef.current = null;
          }
          clearSectionPlaybackState().catch(() => undefined);
          clearAllSavedVideoPositions(filesRef.current).catch(() => undefined);
          setFiles([]);
          setIndex(0);
          setUri("");
          setResumePositionMs(0);
          setVideoBuffering(false);
          setShowBufferIndicator(false);
          return;
        }

        // Avoid "No Media Uploaded" on transient empty responses while upload/apply is settling.
        emptyFetchCountRef.current += 1;
        if (!filesRef.current.length && emptyFetchCountRef.current >= EMPTY_FETCH_CLEAR_THRESHOLD) {
          setFiles([]);
          setIndex(0);
        }
        scheduleRetryLoadRef.current();
      } catch (error) {
        if (cancelled) return;
        console.log("Media load error:", error);
        scheduleRetryLoadRef.current();
      }
    };
    load();
    return () => {
      // A slower cache/config read from the previous version must never replace
      // the newer section playlist after a save or reconnect.
      cancelled = true;
    };
  }, [sectionIndex, server, mediaVersion, sourceType, sourceUrl, playlistNamesForLoad, mediaUrlsForLoad, mediaItemsForLoad, isMultiPaneLayout, cloudMode, clearSectionPlaybackState, clearAllSavedVideoPositions]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.template || sourceTemplates.length <= 1) {
      setTemplateIndex(0);
      return;
    }
    if (playerPaused) return;
    const durationMs = getSlideDurationMs();
    const timer = setInterval(() => {
      setTemplateIndex((prev) => (prev + 1) % sourceTemplates.length);
    }, durationMs);
    return () => clearInterval(timer);
  }, [sourceType, sourceTemplates.length, sectionIndex, config?.sections, playerPaused, getSlideDurationMs]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    videoRetryCountRef.current = 0;
    setVideoReloadToken(0);
    const currentUri = uriRef.current;

    const file = files[index];
    const identity = getMediaIdentity(file);
    const contentIdentity = getMediaContentIdentity(file);
    const fileSize = Number(file?.size || 0);
    // Prefer HTTP streaming for large videos to avoid OOM, unless we are waiting for cache.
    const isVideo = isVideoFile(file);
    const isLargeVideo = isVideo && fileSize > LARGE_VIDEO_STREAM_THRESHOLD_BYTES;
    const localPlayableUri = normalizeMediaUri(String(file?.remoteUrl || ""));
    const hasLocalPlayableUri = isLocalPlayableUri(localPlayableUri);
    const preferStreaming = !isUsbSourceItem(file) && shouldPreferStreamingForVideo(file, server);
    const holdForCache =
      HOLD_LARGE_VIDEO_UNTIL_CACHED &&
      isLargeVideo &&
      !hasLocalPlayableUri &&
      !!server &&
      !!file?.url;

    let nextUri = "";
    if (holdForCache) {
      nextUri = "";
    } else if (cloudMode && isVideo && !hasLocalPlayableUri && /^https?:\/\//i.test(localPlayableUri)) {
      // NativeVideoPlayer cannot send headers; Cloud URLs carry a short-lived
      // device-scoped query credential so remote video can stream securely.
      nextUri = localPlayableUri;
    } else if (cloudMode && isVideo && hasLocalPlayableUri) {
      // resolveCachedMediaItems replaces remoteUrl with a verified file:// URL.
      // Do not fall through to file.url here: it is the config identity URL and
      // intentionally has no device JWT, so native playback receives 401 after
      // a video has been cached. The verified local file is the Cloud source
      // for all later playlist cycles and for offline playback.
      nextUri = localPlayableUri;
    } else if (cloudMode && !isVideo && hasLocalPlayableUri) {
      // Cloud playlists are cached per selected asset. Do not require the
      // unrelated global media list to be fully cached before using this
      // already-verified local image; that list may be unavailable offline.
      nextUri = localPlayableUri;
    } else if (!preferStreaming && !isVideo && hasLocalPlayableUri && isListFullyCached) {
      nextUri = localPlayableUri;
    } else if (preferStreaming && server && file?.url) {
      nextUri = /^https?:\/\//i.test(file.url) ? normalizeMediaUri(file.url) : buildRemoteMediaUri(server, file.url, file?.mtimeMs || mediaVersion);
    } else if (!isUsbSourceItem(file) && server && file?.url) {
      nextUri = /^https?:\/\//i.test(file.url) ? normalizeMediaUri(file.url) : buildRemoteMediaUri(server, file.url, file?.mtimeMs || mediaVersion);
    } else if (file.remoteUrl) {
      nextUri = !preferStreaming && isListFullyCached
        ? localPlayableUri
        : (!isUsbSourceItem(file) && server && file?.url
          ? (/^https?:\/\//i.test(file.url) ? normalizeMediaUri(file.url) : buildRemoteMediaUri(server, file.url, file?.mtimeMs || mediaVersion))
          : localPlayableUri);
    }

    if (!nextUri) {
      if (file?.remoteUrl) {
        nextUri = !preferStreaming && isListFullyCached
          ? normalizeMediaUri(String(file.remoteUrl || ""))
          : (!isUsbSourceItem(file) && server && file?.url
            ? (/^https?:\/\//i.test(file.url) ? normalizeMediaUri(file.url) : buildRemoteMediaUri(server, file.url, file?.mtimeMs || mediaVersion))
            : normalizeMediaUri(String(file.remoteUrl || "")));
      } else if (!isUsbSourceItem(file) && server && file?.url) {
        nextUri = /^https?:\/\//i.test(file.url) ? normalizeMediaUri(file.url) : buildRemoteMediaUri(server, file.url, file?.mtimeMs || mediaVersion);
      }
    }

    // Two-phase switch: once full list is cached, prefer local and never fall back to remote.
    if (isListFullyCached && !preferStreaming && !isVideo) {
      const localUri = normalizeMediaUri(String(file?.remoteUrl || ""));
      if (isLocalPlayableUri(localUri)) {
        nextUri = localUri;
      } else {
        nextUri = "";
      }
    }

    const pinned = pinnedMediaUriRef.current;
    const hasLocalPlayableForNext =
      isLocalPlayableUri(normalizeMediaUri(String(file?.remoteUrl || ""))) ||
      isLocalPlayableUri(nextUri);
    const currentStreamToken = cloudMode ? getUrlQueryValue(currentUri, "deviceToken") : "";
    const refreshedStreamUrl = cloudMode
      ? normalizeMediaUri(String(file?.streamUrl || ""))
      : "";
    const refreshedStreamToken = getUrlQueryValue(refreshedStreamUrl, "deviceToken");
    if (
      cloudMode &&
      isVideo &&
      currentStreamToken &&
      refreshedStreamToken &&
      currentStreamToken !== refreshedStreamToken &&
      /^https?:\/\//i.test(currentUri) &&
      /^https?:\/\//i.test(refreshedStreamUrl)
    ) {
      // Refresh an hour-lived device stream URL at its natural token renewal
      // point. Resume from the saved position and use a verified local cache
      // when available, so an overnight looping video does not expire black.
      const refreshedUri = hasLocalPlayableUri ? localPlayableUri : refreshedStreamUrl;
      prepareVideoReloadFromCurrentPosition();
      pinnedMediaUriRef.current = { identity, uri: refreshedUri };
      setUri(refreshedUri);
      setVideoReloadToken((previous) => previous + 1);
      return;
    }
    if (
      isVideo &&
      pinned &&
      pinned.identity === identity &&
      /^https?:\/\//i.test(pinned.uri) &&
      isLocalPlayableUri(nextUri) &&
      !hasLocalPlayableForNext
    ) {
      // Avoid switching from remote to local mid-playback (causes pause on some TVs).
      nextUri = pinned.uri;
    } else {
      pinnedMediaUriRef.current = nextUri ? { identity, uri: nextUri } : null;
    }

    // Avoid swapping the current media source mid-playback when only cache state changes.
    if (
      indexRef.current === index &&
      pinnedContentIdentityRef.current === contentIdentity &&
      currentUri &&
      nextUri &&
      nextUri !== currentUri &&
      server
    ) {
      return;
    }

    if (
      isVideo &&
      currentUri &&
      nextUri &&
      nextUri !== currentUri &&
      /^https?:\/\//i.test(currentUri) &&
      isLocalPlayableUri(nextUri)
    ) {
      // Keep the active stream stable; switch to local on the next video load only.
      return;
    }

    pinnedContentIdentityRef.current = contentIdentity;
    if (!nextUri && currentUri && pinnedContentIdentityRef.current === contentIdentity) {
      // Avoid dropping to blank when source is temporarily unavailable.
      return;
    }
    if (!nextUri) {
      const cachedUri = lastGoodUriByIdentityRef.current[contentIdentity] || lastGoodAnyUriRef.current;
      if (cachedUri) {
        setUri(cachedUri);
        return;
      }
    }
    if (nextUri) {
      lastGoodUriByIdentityRef.current[contentIdentity] = nextUri;
      lastGoodAnyUriRef.current = nextUri;
    }
    setUri(nextUri || "");
  }, [files, index, server, sourceType, mediaVersion, cloudMode, isListFullyCached]);

  useEffect(() => {
    if (!playlistRestoreReady) return;
    if (sourceType !== SOURCE_TYPES.multimedia) {
      setResumePositionMs(0);
      videoProgressRef.current = { positionMs: 0, durationMs: 0 };
      return;
    }
    const active = files[index];
    if (!active || !isVideoFile(active)) {
      setResumePositionMs(0);
      videoProgressRef.current = { positionMs: 0, durationMs: 0 };
      return;
    }
    const activeIdentity = getMediaContentIdentity(active);
    const knownDuration = Math.max(0, Number(durationByIdentityRef.current[activeIdentity] || 0));
    if (!resumeRestoreAllowedRef.current) {
      setResumePositionMs(0);
      videoProgressRef.current = { positionMs: 0, durationMs: knownDuration };
      return;
    }
    resumeRestoreAllowedRef.current = false;

    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(getPlaybackResumeKey(active));
        if (cancelled || !raw) {
          if (!cancelled) setResumePositionMs(0);
          return;
        }
        const parsed = JSON.parse(String(raw || "{}"));
        const restoredPosition = Math.max(0, Math.round(Number(parsed?.positionMs || 0)));
        const restoredDuration = Math.max(0, Math.round(Number(parsed?.durationMs || 0)));
        videoProgressRef.current = {
          positionMs: restoredPosition,
          durationMs: restoredDuration,
        };
        if (!cancelled) {
          setResumePositionMs(restoredPosition);
        }
        if (restoredDuration > 1000 && durationByIdentityRef.current[activeIdentity] !== restoredDuration) {
          durationByIdentityRef.current = {
            ...durationByIdentityRef.current,
            [activeIdentity]: restoredDuration,
          };
        }
      } catch {
        if (!cancelled) setResumePositionMs(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [files, index, sourceType, sectionIndex, playlistRestoreReady, getPlaybackResumeKey]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) {
      setCacheProgress(0);
      setCacheProgressByPath({});
      pdfRetryCountRef.current = 0;
      setPdfReloadToken(0);
      setForceLocalRestart(false);
      setImageSlotUrls({ a: "", b: "" });
      setImageSlotLoaded({ a: false, b: false });
      setImageVisibleSlot("a");
      return;
    }
    const active = files[index];
    const pathKey = String(active?.url || "");
    if (!pathKey) {
      setCacheProgress(0);
      setForceLocalRestart(false);
      return;
    }

    const initial = getCacheProgress(pathKey);
    setCacheProgress(initial?.percent || 0);

    const unsubscribe = subscribeCacheProgress((path, progress) => {
      if (path !== pathKey) return;
      setCacheProgress(progress?.percent || 0);
    });

    return () => {
      unsubscribe();
    };
  }, [files, index, sourceType]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    const current = files[index];
    if (!current) return;
    const fileType = String(current?.type || "").toLowerCase();
    const isVideo = isVideoFile(current);
    const isPdf = fileType === "pdf" || /\.pdf$/i.test(current?.originalName || current?.name || "");
    const isText = fileType === "text" || /\.txt$/i.test(current?.originalName || current?.name || "");
    const isImage = !isVideo && !isPdf && !isText;
    if (!isImage) return;

    const buildPlayableUri = (entry: any, fallback = "") => {
      if (!entry) return fallback;
      const localUri = normalizeMediaUri(String(entry?.remoteUrl || ""));
      if (isLocalPlayableUri(localUri)) return localUri;
      if (cloudMode && /^https?:\/\//i.test(localUri)) return localUri;
      if (!isUsbSourceItem(entry) && server && entry?.url) {
        return /^https?:\/\//i.test(entry.url) ? normalizeMediaUri(entry.url) : buildRemoteMediaUri(server, entry.url, entry?.mtimeMs || mediaVersion);
      }
      return localUri || fallback;
    };

    const currentUri = buildPlayableUri(current, uri);
    const nextIndex = (index + 1) % files.length;
    const nextFile = files[nextIndex];
    const nextFileType = String(nextFile?.type || "").toLowerCase();
    const nextIsVideo = isVideoFile(nextFile);
    const nextIsPdf = nextFileType === "pdf" || /\.pdf$/i.test(nextFile?.originalName || nextFile?.name || "");
    const nextIsText = nextFileType === "text" || /\.txt$/i.test(nextFile?.originalName || nextFile?.name || "");
    const nextIsImage = nextFile && !nextIsVideo && !nextIsPdf && !nextIsText;
    const nextUri = nextIsImage ? buildPlayableUri(nextFile) : "";

    if (cloudMode) {
      const visibleSlot = imageVisibleSlot;
      const stagingSlot: "a" | "b" = visibleSlot === "a" ? "b" : "a";
      const currentAlreadyVisible =
        imageSlotUrls[visibleSlot] === currentUri && imageSlotLoaded[visibleSlot];
      const currentSlot = currentAlreadyVisible ? visibleSlot : stagingSlot;
      imageDesiredSlotRef.current = currentSlot;
      if (!currentAlreadyVisible && imageSlotUrls[stagingSlot] === currentUri && imageSlotLoaded[stagingSlot]) {
        setImageVisibleSlot(stagingSlot);
      }

      setImageSlotUrls((prev) => {
        const next = { ...prev };
        if (next[currentSlot] !== currentUri) next[currentSlot] = currentUri;
        // Keep the prior visible image until the incoming image has loaded.
        // Once current is visible, stage the next image in the hidden slot.
        if (currentAlreadyVisible && next[stagingSlot] !== nextUri) next[stagingSlot] = nextUri;
        return next.a === prev.a && next.b === prev.b ? prev : next;
      });

      setImageSlotLoaded((prev) => {
        const next = { ...prev };
        if (imageSlotUrls[currentSlot] !== currentUri) next[currentSlot] = false;
        if (currentAlreadyVisible && imageSlotUrls[stagingSlot] !== nextUri) next[stagingSlot] = false;
        return next.a === prev.a && next.b === prev.b ? prev : next;
      });
      return;
    }

    const activeSlot = imageVisibleSlot;
    const hiddenSlot: "a" | "b" = activeSlot === "a" ? "b" : "a";
    imageDesiredSlotRef.current = activeSlot;

    setImageSlotUrls((prev) => {
      const next = { ...prev };
      let changed = false;
      if (next[activeSlot] !== currentUri) {
        next[activeSlot] = currentUri;
        changed = true;
      }
      if (next[hiddenSlot] !== nextUri) {
        next[hiddenSlot] = nextUri;
        changed = true;
      }
      return changed ? next : prev;
    });

    setImageSlotLoaded((prev) => {
      const next = { ...prev };
      if (imageSlotUrlsRef.current[activeSlot] !== currentUri) next[activeSlot] = false;
      if (imageSlotUrlsRef.current[hiddenSlot] !== nextUri) next[hiddenSlot] = false;
      if (next.a === prev.a && next.b === prev.b) return prev;
      return next;
    });
  }, [files, index, uri, sourceType, server, mediaVersion, imageVisibleSlot, imageSlotUrls, imageSlotLoaded, cloudMode]);

  const activeImageFile = files[index];
  const activeImageType = String(activeImageFile?.type || "").toLowerCase();
  const activeIsPdf = activeImageType === "pdf" || /\.pdf$/i.test(activeImageFile?.originalName || activeImageFile?.name || "");
  const activeIsText = activeImageType === "text" || /\.txt$/i.test(activeImageFile?.originalName || activeImageFile?.name || "");
  const currentImageUri = cloudMode && activeImageFile && !isVideoFile(activeImageFile) && !activeIsPdf && !activeIsText
    ? normalizeMediaUri(uri)
    : "";

  useEffect(() => {
    setCloudImageLoadedUri("");
  }, [currentImageUri]);

  const handleCloudImageLoad = (loadedUri: string) => {
    if (!loadedUri || loadedUri !== normalizeMediaUri(uri)) return;
    failedCloudImageUrisRef.current.delete(loadedUri);
    setCloudImageLoadedUri(loadedUri);
    // Report recovery so the backend can clear a sticky playback-error chip
    // after a transient slow load. Deduped per URI per mount.
    if (cloudMode && !cloudOkReportedRef.current.has(loadedUri)) {
      cloudOkReportedRef.current.add(loadedUri);
      const active = filesRef.current[indexRef.current];
      if (active && typeof onPlaybackSuccessRef.current === "function") {
        onPlaybackSuccessRef.current({
          section: sectionIndex + 1,
          name: active.originalName || active.name || "Image media",
          mediaType: active.type || "image",
        });
      }
    }
  };

  const handleCloudImageError = (failedUri: string) => {
    if (!failedUri || failedUri !== normalizeMediaUri(uri)) return;
    if (failedCloudImageUrisRef.current.has(failedUri)) return;
    failedCloudImageUrisRef.current.add(failedUri);
    if (typeof onPlaybackError === "function") {
      onPlaybackError({
        section: sectionIndex + 1,
        name: currentFile?.originalName || currentFile?.name || "Image media",
        mediaType: currentFile?.type || "image",
        message: "Image failed to load",
      });
    }
    if (filesRef.current.length > 1) goNextRef.current();
    else handleRenderErrorRef.current();
  };

  useEffect(() => {
    if (!cloudMode || !currentImageUri || playerPaused) return;
    const watchedUri = currentImageUri;
    const timeout = setTimeout(() => {
      if (!isMountedRef.current || cloudImageLoadedUri === watchedUri) return;
      const active = filesRef.current[indexRef.current];
      if (normalizeMediaUri(uri) !== watchedUri || !active || isVideoFile(active)) return;
      if (!failedCloudImageUrisRef.current.has(watchedUri)) {
        failedCloudImageUrisRef.current.add(watchedUri);
        if (typeof onPlaybackErrorRef.current === "function") {
          onPlaybackErrorRef.current({
            section: sectionIndex + 1,
            name: active.originalName || active.name || "Image media",
            mediaType: active.type || "image",
            message: "Cloud image did not finish loading",
          });
        }
      }
      if (filesRef.current.length > 1) goNextRef.current();
    }, 15000);
    return () => clearTimeout(timeout);
  }, [cloudMode, currentImageUri, cloudImageLoadedUri, playerPaused, uri, files, index, sectionIndex]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const active = files[index];
    if (isVideoFile(active)) return;
    // Cloud images use an active-image load event and one authoritative timer;
    // the LAN/slot watchdog must not race that timer and skip a slide.
    if (cloudMode) return;
    if (playerPaused) return;
    const watchdog = setInterval(() => {
      if (!filesRef.current.length || filesRef.current.length === 1) return;
      const elapsed = Date.now() - lastIndexChangeAtRef.current;
      if (elapsed > getSlideDurationMs() * 1.6 && isNextImageReadyRef.current()) {
        goNextRef.current();
      }
    }, 1200);
    return () => clearInterval(watchdog);
  }, [files, index, sourceType, config, sectionIndex, imageSlotLoaded, imageSlotUrls, imageVisibleSlot, playerPaused, cloudMode, getSlideDurationMs]);

  const getNextIndexForPlayback = () => {
    if (!files.length) return indexRef.current;
    if (files.length === 1) return indexRef.current;
    return getPlaylistAdvanceState(filesRef.current.length, indexRef.current).nextIndex;
  };

  const isNextImageReady = () => {
    if (!filesRef.current.length || filesRef.current.length < 2) return true;
    const nextIndex = getNextIndexForPlayback();
    const nextFile = filesRef.current[nextIndex];
    if (!nextFile || isVideoFile(nextFile)) return true;
    const nextType = String(nextFile?.type || "").toLowerCase();
    const nextIsText =
      nextType === "text" || /\.txt$/i.test(nextFile?.originalName || nextFile?.name || "");
    const nextIsPdf =
      nextType === "pdf" || /\.pdf$/i.test(nextFile?.originalName || nextFile?.name || "");
    if (nextIsText || nextIsPdf) return true;
    const nextSlot = imageVisibleSlot === "a" ? "b" : "a";
    const nextUri = imageSlotUrlsRef.current[nextSlot];
    if (!nextUri) return false;
    if (cloudMode) {
      const resolveCloudImageUri = (item: any) => {
        const remote = normalizeMediaUri(String(item?.remoteUrl || ""));
        if (isLocalPlayableUri(remote) || /^https?:\/\//i.test(remote)) return remote;
        const itemUrl = String(item?.url || "");
        if (!itemUrl || !server) return remote;
        return /^https?:\/\//i.test(itemUrl)
          ? normalizeMediaUri(itemUrl)
          : buildRemoteMediaUri(server, itemUrl, item?.mtimeMs || mediaVersion);
      };
      const activeFile = filesRef.current[indexRef.current];
      const activeType = String(activeFile?.type || "").toLowerCase();
      const cloudActiveIsText = activeType === "text" || /\.txt$/i.test(activeFile?.originalName || activeFile?.name || "");
      const cloudActiveIsPdf = activeType === "pdf" || /\.pdf$/i.test(activeFile?.originalName || activeFile?.name || "");
      if (!isVideoFile(activeFile) && !cloudActiveIsText && !cloudActiveIsPdf) {
        const currentSlot = imageDesiredSlotRef.current;
        const expectedCurrentUri = resolveCloudImageUri(activeFile);
        if (
          currentSlot !== imageVisibleSlot ||
          !imageSlotLoaded[currentSlot] ||
          imageSlotUrlsRef.current[currentSlot] !== expectedCurrentUri
        ) return false;
      }
      const expectedNextUri = resolveCloudImageUri(nextFile);
      if (nextUri !== expectedNextUri) return false;
      if (failedCloudImageUrisRef.current.has(expectedNextUri)) return true;
    }
    return !!imageSlotLoaded[nextSlot];
  };
  isNextImageReadyRef.current = isNextImageReady;

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const total = files.length;
    const indices = [index, (index + 1) % total].filter((i, pos, arr) => arr.indexOf(i) === pos);
    const items = indices.map((i) => files[i]).filter(Boolean);
    const key = items.map((item) => getMediaStableIdentity(item)).join("|");
    if (!key || key === prefetchKeyRef.current) return;
    prefetchKeyRef.current = key;
    prefetchMediaItems(items).then(async () => {
      if (!cloudMode) return;
      const cachedItems = await resolveCachedMediaItems(files);
      setFiles((prev) => {
        if (!Array.isArray(prev) || prev.length !== files.length || prev.some((item, i) => item?.url !== files[i]?.url)) return prev;
        const playbackChanged = cachedItems.some((item, i) => item?.localPath !== prev[i]?.localPath || item?.remoteUrl !== prev[i]?.remoteUrl);
        return playbackChanged ? cachedItems : prev;
      });
    }).catch(() => undefined);
  }, [files, index, sourceType, cloudMode]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const signature = buildListSignature(files);
    if (!signature || signature === listPrefetchKeyRef.current) return;
    listPrefetchKeyRef.current = signature;
    // Cloud assignments must be fully available after restart/offline; LAN keeps
    // its existing lighter background-cache policy.
    prefetchMediaItems(cloudMode ? files : files.filter((item) => !isVideoFile(item)));
  }, [files, sourceType, cloudMode]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    const paths = new Set<string>();
    const initial: Record<string, number> = {};
    files.forEach((file) => {
      const pathKey = String(file?.url || "");
      if (!pathKey) return;
      paths.add(pathKey);
      const existing = getCacheProgress(pathKey);
      if (existing?.percent) {
        initial[pathKey] = existing.percent;
      }
    });
    cachePathSetRef.current = paths;
    cacheRefreshDoneRef.current = new Set(
      Array.from(cacheRefreshDoneRef.current).filter((path) => paths.has(path))
    );
    setCacheProgressByPath(initial);

    const unsubscribe = subscribeCacheProgress((path, progress) => {
      if (!cachePathSetRef.current.has(path)) return;
      const percent = Number(progress?.percent || 0);
      setCacheProgressByPath((prev) => {
        if (prev[path] === percent) return prev;
        return { ...prev, [path]: percent };
      });
    });

    return () => {
      unsubscribe();
    };
  }, [files, sourceType]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const active = files[index];
    const pathKey = String(active?.url || "");
    if (!pathKey) return;
    // Cloud video continues streaming until its natural boundary. The next
    // playlist item will use its cached file, which prevents a decoder reset
    // and a visible black frame while a download completes.
    // Cloud images must also skip this LAN cache-refresh: getMediaFiles reads
    // the global 'cloud-config' playbackOverride (base + every schedule
    // profile), so it would replace this section's playlist with a mixed
    // union and can clear it to empty when any union item is uncached.
    if (cloudMode) return;
    if (cacheProgress < 100) return;
    if (cacheRefreshDoneRef.current.has(pathKey)) return;

    cacheRefreshDoneRef.current.add(pathKey);
    let cancelled = false;
    (async () => {
      const MAX_RETRIES = 3;
      const RETRY_DELAY_MS = 500;
      for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
        try {
          const list = await getMediaFiles(sectionIndex, playlistNamesForLoad);
          if (cancelled || !isMountedRef.current) return;
          if (Array.isArray(list) && list.length) {
            setFiles((prev) => (areMediaListsEqual(prev, list) ? prev : list));
            setIndex(findMatchingIndex(list, filesRef.current[indexRef.current], indexRef.current));
            const activeItem = list.find(
              (entry) =>
                getMediaStableIdentity(entry) === getMediaStableIdentity(active)
            );
            if (activeItem) {
              const localUri = normalizeMediaUri(String(activeItem?.remoteUrl || ""));
              if (isLocalPlayableUri(localUri) && localUri !== uriRef.current) {
                const localPath = localUri.replace(/^file:\/\//i, "");
                const exists = /^file:\/\//i.test(localUri) ? await RNFS.exists(localPath) : true;
                if (exists) {
                  if (isVideoFile(activeItem)) {
                    prepareVideoReloadFromCurrentPosition();
                    pinnedMediaUriRef.current = {
                      identity: getMediaIdentity(activeItem),
                      uri: localUri,
                    };
                    setUri(localUri);
                    setVideoReloadToken((prev) => prev + 1);
                    return;
                  }
                  if (!uriRef.current) {
                    setUri(localUri);
                  }
                  return;
                }
              } else if (localUri && localUri === uriRef.current) {
                return;
              }
            }
          }
        } catch {
          // ignore refresh failures
        }
        if (attempt < MAX_RETRIES - 1) {
          await new Promise<void>((resolve) => {
            setTimeout(() => resolve(), RETRY_DELAY_MS);
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cacheProgress, files, index, sectionIndex, sourceType, cloudMode, playlistNamesForLoad]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;

    const file = files[index];
    const isVideo = isVideoFile(file);
    if (!isVideo) return;

    const localPlayableUri = normalizeMediaUri(String(file?.remoteUrl || ""));
    const hasLocalPlayableUri = isLocalPlayableUri(localPlayableUri);
    const usingRemote = /^https?:\/\//i.test(uri);

    if (!hasLocalPlayableUri || !usingRemote) return;

    if (cacheProgress >= 100) return;

    if (pendingLocalSwitchRef.current) return;

    // When cache finishes, switch once to local at the next natural end (avoid mid-play glitch).
    pendingLocalSwitchRef.current = setTimeout(() => {
      pendingLocalSwitchRef.current = null;
      if (!isMountedRef.current) return;
      // Keep the current source stable; cached/local source will be used on the next natural load.
    }, 3000);

    return () => {
      if (pendingLocalSwitchRef.current) {
        clearTimeout(pendingLocalSwitchRef.current);
        pendingLocalSwitchRef.current = null;
      }
    };
  }, [files, index, uri, sourceType, cacheProgress]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const allFilesCached = files.every((entry) => {
      const pathKey = String(entry?.url || "");
      const progress = pathKey ? Number(cacheProgressByPath[pathKey] || 0) : 0;
      const hasLocalPath = !!String(entry?.localPath || "").trim();
      const hasLocalUri = isLocalPlayableUri(String(entry?.remoteUrl || ""));
      return hasLocalPath || hasLocalUri || progress >= 100;
    });
    if (!allFilesCached) return;
    // Full cache should help the next load; do not restart the active video here.
  }, [files, sourceType, cacheProgressByPath]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const file = files[index];
    if (!file || !isVideoFile(file)) return;
    const localPlayableUri = normalizeMediaUri(String(file?.remoteUrl || ""));
    const hasLocalPlayableUri = isLocalPlayableUri(localPlayableUri);
    const usingRemote = /^https?:\/\//i.test(uri);
    if (hasLocalPlayableUri && usingRemote) return;
  }, [files, index, uri, sourceType]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const file = files[index];
    if (!isVideoFile(file)) return;
    videoFade.setValue(1);
  }, [files, index, uri, sourceType, videoFade]);

  useEffect(() => {
    if (!cloudMode || playerPaused || sourceType !== SOURCE_TYPES.multimedia) return;
    const active = files[index];
    if (!isVideoFile(active) || !isLocalPlayableUri(uri)) return;
    const activeIdentity = getMediaStableIdentity(active);
    const watchdog = setInterval(() => {
      if (!isMountedRef.current || !videoReadyRef.current) return;
      const current = filesRef.current[indexRef.current];
      if (getMediaStableIdentity(current) !== activeIdentity) return;
      const lastProgressAt = Number(lastObservedVideoProgressAtRef.current || 0);
      if (!lastProgressAt || Date.now() - lastProgressAt < 30000) return;
      // Throttle recovery attempts so one stalled native decoder produces one
      // retry at a time. handleRenderError eventually skips a bad item when
      // this section has another playlist entry.
      lastObservedVideoProgressAtRef.current = Date.now();
      const stallCount = (cloudVideoStallCountRef.current[activeIdentity] || 0) + 1;
      cloudVideoStallCountRef.current[activeIdentity] = stallCount;
      if (stallCount >= 3) {
        if (filesRef.current.length > 1) {
          goNextRef.current();
        } else if (stallCount === 3 && typeof onPlaybackErrorRef.current === "function") {
          onPlaybackErrorRef.current({
            section: sectionIndex + 1,
            name: active.originalName || active.name || "Video media",
            mediaType: active.type || "video",
            message: "Cached Cloud video stopped making playback progress",
          });
        }
        return;
      }
      handleRenderErrorRef.current();
    }, 5000);
    return () => clearInterval(watchdog);
  }, [cloudMode, playerPaused, sourceType, files, index, uri, videoReloadToken, onPlaybackError, sectionIndex]);

  useEffect(() => {
    return () => {
      if (bufferTimerRef.current) {
        clearTimeout(bufferTimerRef.current);
        bufferTimerRef.current = null;
      }
      setDownloadConcurrencyOverride(null);
    };
  }, []);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const file = files[index];
    if (!isVideoFile(file)) return;
    const visualIdentity = `${getMediaContentIdentity(file)}|${uri}`;
    if (lastAnimatedVideoIdentityRef.current !== visualIdentity) {
      lastAnimatedVideoIdentityRef.current = visualIdentity;
      videoFade.stopAnimation();
      videoFade.setValue(1);
    }
    videoReadyRef.current = false;
    if (readyTimeoutRef.current) clearTimeout(readyTimeoutRef.current);
    readyTimeoutRef.current = setTimeout(() => {
      if (!isMountedRef.current) return;
      if (videoReadyRef.current) return;
      handleRenderErrorRef.current();
    }, VIDEO_READY_TIMEOUT_MS);
    return () => {
      if (readyTimeoutRef.current) {
        clearTimeout(readyTimeoutRef.current);
        readyTimeoutRef.current = null;
      }
    };
  }, [files, index, uri, sourceType, videoFade]);

  useEffect(() => {
    const localSectionHasVideo = files.some((entry) => isVideoFile(entry));
    const localSlideOverscanPx = 2;
    const active = files[index];
    const activeIsVideo = isVideoFile(active);
    const animationType =
      cloudMode || (localSectionHasVideo && activeIsVideo)
        ? "none"
        : config?.animation || "none";
    const direction =
      config?.sections?.[sectionIndex]?.slideDirection || "left";
    const introOpacity = activeIsVideo ? 0.992 : 0.975;
    const settleDuration = activeIsVideo ? 260 : 320;
    const settleEase = Easing.out(Easing.bezier(0.22, 1, 0.36, 1));
    const slideEase = Easing.linear;
    const slideDuration = activeIsVideo ? 980 : 700;

    if (animationType === "fade") {
      translateX.setValue(0);
      translateY.setValue(0);
      backdropTranslateX.setValue(0);
      backdropTranslateY.setValue(0);
      rotateY.setValue(0);
      scale.setValue(1);
      opacity.setValue(introOpacity);
      Animated.timing(opacity, {
        toValue: 1,
        duration: settleDuration,
        easing: settleEase,
        useNativeDriver: true,
      }).start();
      return;
    }

    if (animationType === "zoom") {
      translateX.setValue(0);
      translateY.setValue(0);
      backdropTranslateX.setValue(0);
      backdropTranslateY.setValue(0);
      rotateY.setValue(0);
      opacity.setValue(introOpacity);
      scale.setValue(activeIsVideo ? 1.018 : 1.04);
      Animated.parallel([
        Animated.timing(scale, {
          toValue: 1,
          duration: settleDuration + 20,
          easing: settleEase,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: settleDuration,
          easing: settleEase,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    if (animationType === "flip") {
      translateX.setValue(0);
      translateY.setValue(0);
      backdropTranslateX.setValue(0);
      backdropTranslateY.setValue(0);
      scale.setValue(1);
      opacity.setValue(Math.max(introOpacity, 0.985));
      rotateY.setValue(activeIsVideo ? 4 : 7);
      Animated.parallel([
        Animated.timing(rotateY, {
          toValue: 0,
          duration: settleDuration + 40,
          easing: settleEase,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: settleDuration,
          easing: settleEase,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    if (animationType === "none") {
      translateX.setValue(0);
      translateY.setValue(0);
      backdropTranslateX.setValue(0);
      backdropTranslateY.setValue(0);
      opacity.setValue(1);
      rotateY.setValue(0);
      scale.setValue(1);
      return;
    }

    // Start the next item fully outside the visible section so slide begins from the edge.
    const horizontalDistance = Math.max(1, Math.round(containerLayout.width) + localSlideOverscanPx);
    const verticalDistance = Math.max(1, Math.round(containerLayout.height) + localSlideOverscanPx);
    opacity.setValue(1);
    scale.setValue(1);
    rotateY.setValue(0);
    translateX.setValue(0);
    translateY.setValue(0);
    backdropTranslateX.setValue(0);
    backdropTranslateY.setValue(0);
    if (direction === "left") translateX.setValue(horizontalDistance);
    if (direction === "right") translateX.setValue(-horizontalDistance);
    if (direction === "top") translateY.setValue(verticalDistance);
    if (direction === "bottom") translateY.setValue(-verticalDistance);
    if (direction === "left") backdropTranslateX.setValue(0);
    if (direction === "right") backdropTranslateX.setValue(0);
    if (direction === "top") backdropTranslateY.setValue(0);
    if (direction === "bottom") backdropTranslateY.setValue(0);

    Animated.parallel([
      Animated.timing(
          direction === "left" || direction === "right" ? translateX : translateY,
          {
            toValue: 0,
            duration: slideDuration,
            easing: slideEase,
            useNativeDriver: true,
          }
        ),
        Animated.timing(
          direction === "left"
            ? backdropTranslateX
            : direction === "right"
            ? backdropTranslateX
            : backdropTranslateY,
          {
            toValue:
              direction === "left"
                ? -horizontalDistance
                : direction === "right"
                ? horizontalDistance
                : direction === "top"
                ? -verticalDistance
                : verticalDistance,
            duration: slideDuration,
            easing: slideEase,
            useNativeDriver: true,
          }
        ),
      ]).start();
  }, [files, index, config?.animation, config?.sections, sectionIndex, opacity, rotateY, scale, translateX, translateY, backdropTranslateX, backdropTranslateY, containerLayout, cloudMode]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;

    if (timerRef.current) clearTimeout(timerRef.current);
    // A section with one asset has nothing to advance to. Do not create a
    // slide-duration deadline for it: both LAN and Cloud render through this
    // component, so this keeps the only image/PDF/text item visually stable.
    if (files.length < 2) {
      pausedSlideRemainingMsRef.current = null;
      slideDeadlineRef.current = 0;
      return;
    }
    if (playerPaused) return;
    const timerGeneration = ++playbackTimerGenerationRef.current;
    const file = files[index];
    const isVideo = isVideoFile(file);
    if (!isVideo) {
      const fileType = String(file?.type || "").toLowerCase();
      const fileIsPdf = fileType === "pdf" || /\.pdf$/i.test(file?.originalName || file?.name || "");
      const fileIsText = fileType === "text" || /\.txt$/i.test(file?.originalName || file?.name || "");
      const isImage = cloudMode && !fileIsPdf && !fileIsText;
      if (isImage && (!currentImageUri || cloudImageLoadedUri !== currentImageUri)) return;
      const duration = pausedSlideRemainingMsRef.current ??
        (config?.sections?.[sectionIndex]?.slideDuration ||
          config?.slideDuration ||
          5) * 1000;
      pausedSlideRemainingMsRef.current = null;
      slideDeadlineRef.current = Date.now() + duration;
      const advanceWhenReady = () => {
        if (playbackTimerGenerationRef.current !== timerGeneration || !isMountedRef.current) return;
        if (isImage) {
          slideDeadlineRef.current = 0;
          goNextRef.current();
          return;
        }
        const cloudImageWaitExpired =
          cloudMode &&
          slideDeadlineRef.current > 0 &&
          Date.now() - slideDeadlineRef.current >= 1500;
        if (isNextImageReadyRef.current() || cloudImageWaitExpired) {
          if (cloudImageWaitExpired && !isNextImageReadyRef.current()) {
            console.warn(`[Cloud SlideRenderer] section=${sectionIndex + 1} image preload timed out; advancing playlist`);
          }
          slideDeadlineRef.current = 0;
          goNextRef.current();
          return;
        }
        if (cloudMode) {
          timerRef.current = setTimeout(advanceWhenReady, 100);
          return;
        }
        // Preserve the existing LAN fallback when its image preloader misses.
        timerRef.current = setTimeout(() => {
          if (playbackTimerGenerationRef.current !== timerGeneration || !isMountedRef.current) return;
          slideDeadlineRef.current = 0;
          goNextRef.current();
        }, 450);
      };
      timerRef.current = setTimeout(() => {
        advanceWhenReady();
      }, duration);
    }
    return () => {
      if (playbackTimerGenerationRef.current === timerGeneration) {
        playbackTimerGenerationRef.current += 1;
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      if (playerPausedRef.current && slideDeadlineRef.current > 0) {
        pausedSlideRemainingMsRef.current = Math.max(0, slideDeadlineRef.current - Date.now());
      }
      slideDeadlineRef.current = 0;
    };
  }, [index, files, config, sectionIndex, sourceType, imageSlotLoaded, imageSlotUrls, imageVisibleSlot, playerPaused, cloudMode, currentImageUri, cloudImageLoadedUri]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const targetAt = Number(sectionTimeline?.syncAt || playlistSyncAt || 0);
    if (!targetAt) return;
    let cancelled = false;
    const runSync = async () => {
      if (cancelled || !isMountedRef.current) return;
      resumeRestoreAllowedRef.current = false;
    videoProgressRef.current = { positionMs: 0, durationMs: 0 };
    lastObservedVideoPositionRef.current = 0;
    lastObservedVideoProgressAtRef.current = 0;
    setResumePositionMs(0);
      setForceLocalRestart(false);
      lastStableVideoProgressRef.current = {};
      lastVideoRecoveryAtRef.current = {};
      await clearSectionPlaybackState();
      await clearAllSavedVideoPositions(filesRef.current);
      if (cancelled || !isMountedRef.current) return;
      setIndex(0);
      setVideoReloadToken((prev) => prev + 1);
    };

    const delay = Math.max(0, targetAt - Date.now());
    const timer = setTimeout(() => {
      runSync().catch(() => {
        // ignore sync errors
      });
    }, delay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    playlistSyncAt,
    sectionTimeline?.syncAt,
    sectionTimeline?.cycleId,
    sectionTimeline?.mediaSignature,
    sectionTimeline?.fileCount,
    sourceType,
    files.length,
    sectionIndex,
    clearSectionPlaybackState,
    clearAllSavedVideoPositions,
  ]);

  useEffect(() => {
    if (sourceType !== SOURCE_TYPES.multimedia) return;
    if (!files.length) return;
    const active = files[index];
    if (isVideoFile(active)) return;
    if (playerPaused) return;
    const timer = setInterval(() => {
      if (!isMountedRef.current) return;
      setPlaybackClock((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [files, sourceType, index, playerPaused]);

  useEffect(() => {
    if (!contentResetVersion) return;
    pinnedMediaUriRef.current = null;
    pinnedContentIdentityRef.current = "";
    lastGoodUriByIdentityRef.current = {};
    lastGoodAnyUriRef.current = "";
    videoTransientErrorRef.current = {};
    badMediaRef.current = {};
    videoProgressRef.current = { positionMs: 0, durationMs: 0 };
    lastStableVideoProgressRef.current = {};
    lastVideoRecoveryAtRef.current = {};
    skipLoopGuardRef.current = 0;
    emptyFetchCountRef.current = 0;
    videoRetryCountRef.current = 0;
    setResumePositionMs(0);
    setForceLocalRestart(false);
    setVideoBuffering(false);
    setShowBufferIndicator(false);
    setTextContent("");
    setPdfSlotUrls({ a: "", b: "" });
    setPdfSlotLoaded({ a: false, b: false });
    setPdfVisibleSlot("a");
    setImageSlotUrls({ a: "", b: "" });
    setImageSlotLoaded({ a: false, b: false });
    setImageVisibleSlot("a");
    setTransitionBackdrop(null);
    setVideoReloadToken((prev) => prev + 1);
    setPdfReloadToken((prev) => prev + 1);
  }, [contentResetVersion]);

  const goNext = () => {
    if (playerPausedRef.current) return;
    if (!files.length) return;
    if (files.length === 1) return;
    if (cloudMode) {
      const activeFile = filesRef.current[indexRef.current];
      const advanceToken = `${indexRef.current}|${getMediaStableIdentity(activeFile)}`;
      if (lastCloudAdvanceTokenRef.current === advanceToken) return;
      // Video end, near-end progress, and image readiness callbacks can fire
      // close together on Android TV. Claim each item once before React updates
      // indexRef so duplicate callbacks cannot skip or replay playlist items.
      lastCloudAdvanceTokenRef.current = advanceToken;
    }
    const { nextIndex, wrappedToStart } = getPlaylistAdvanceState(
      filesRef.current.length,
      indexRef.current
    );
    resumeRestoreAllowedRef.current = false;
    pausedSlideRemainingMsRef.current = null;
    slideDeadlineRef.current = 0;
    setResumePositionMs(0);
    clearSavedPlaybackPosition(filesRef.current[indexRef.current]).catch(() => {
      // ignore
    });
    if (wrappedToStart) {
      lastStableVideoProgressRef.current = {};
      lastVideoRecoveryAtRef.current = {};
      clearAllSavedVideoPositions(filesRef.current).catch(() => {
        // ignore cleanup errors
      });
    }
    setIndex(nextIndex);
  };
  goNextRef.current = goNext;

  // Keep playback simple: always advance when a video ends.

  const currentFileType = String(currentFile?.type || "").toLowerCase();
  const sectionHasVideo =
    sourceType === SOURCE_TYPES.multimedia && files.some((entry) => isVideoFile(entry));
  const isCurrentTextFile =
    sourceType === SOURCE_TYPES.multimedia &&
    !!currentFile &&
    (currentFileType === "text" ||
      /\.txt$/i.test(currentFile?.originalName || currentFile?.name || "")) &&
    !!uri;
  const currentFileSize = Number(currentFile?.size || 0);
  const currentIsVideo = isVideoFile(currentFile);
  const currentFileIdentity = getMediaStableIdentity(currentFile);
  const imagePosterItem = files.find((entry) => {
    if (!entry || isVideoFile(entry)) return false;
    const type = String(entry?.type || "").toLowerCase();
    const name = String(entry?.originalName || entry?.name || entry?.url || "");
    return type !== "pdf" && type !== "text" && !/\.(pdf|txt)(\?.*)?$/i.test(name);
  });
  const videoPosterUri = (() => {
    if (!cloudMode || !currentIsVideo) return "";
    const visiblePoster = imageSlotUrls[imageVisibleSlot];
    if (visiblePoster && imageSlotLoaded[imageVisibleSlot]) return visiblePoster;
    const source = String(imagePosterItem?.remoteUrl || imagePosterItem?.url || "");
    if (!source) return "";
    if (/^https?:\/\//i.test(source) || isLocalPlayableUri(source)) return normalizeMediaUri(source);
    return server ? buildRemoteMediaUri(server, source, imagePosterItem?.mtimeMs || mediaVersion) : "";
  })();
  const mediaResizeMode =
    isUsbSourceItem(currentFile) && !currentIsVideo ? "stretch" : sectionResizeMode;
  const currentLocalPlayableUri = normalizeMediaUri(String(currentFile?.remoteUrl || ""));
  const currentHasLocalPlayableUri = isLocalPlayableUri(currentLocalPlayableUri);
  const emergencyVideoUri =
    currentFile && currentIsVideo
      ? lastGoodUriByIdentityRef.current[getMediaContentIdentity(currentFile)] ||
        lastGoodAnyUriRef.current ||
        ((!isUsbSourceItem(currentFile) && server && currentFile?.url)
          ? (/^https?:\/\//i.test(currentFile.url) ? normalizeMediaUri(currentFile.url) : buildRemoteMediaUri(server, currentFile.url, currentFile?.mtimeMs || mediaVersion))
          : currentLocalPlayableUri || "")
      : "";
  const holdLargeVideo =
    sourceType === SOURCE_TYPES.multimedia &&
      HOLD_LARGE_VIDEO_UNTIL_CACHED &&
      currentIsVideo &&
      currentFileSize > LARGE_VIDEO_STREAM_THRESHOLD_BYTES &&
      !currentHasLocalPlayableUri &&
      !!server &&
      !!currentFile?.url;
  const transitionAnimationType = cloudMode ? "none" : config?.animation || "none";
  const transitionDirection =
    config?.sections?.[sectionIndex]?.slideDirection || "left";
  const slideOverscanPx = 2;
  const slideDistanceX = Math.max(1, Math.round(containerLayout.width) + slideOverscanPx);
  const slideDistanceY = Math.max(1, Math.round(containerLayout.height) + slideOverscanPx);
  const slideTransitionDuration = currentIsVideo ? 980 : 700;

  useEffect(() => {
    if (!cloudMode) return;
    setVideoFrameReady(!currentIsVideo);
  }, [cloudMode, currentFileIdentity, uri, videoReloadToken, currentIsVideo]);

  useEffect(() => {
    if (sectionHasVideo) {
      setTransitionBackdrop(null);
      lastRenderSnapshotRef.current = null;
      return;
    }
    const nextSnapshot =
      sourceType === SOURCE_TYPES.multimedia && currentFile && uri
        ? {
            sourceType,
            uri,
            file: currentFile,
            isVideo: isVideoFile(currentFile),
            textContent,
          }
        : null;
    const previous = lastRenderSnapshotRef.current;
    const currentIsSlideImage =
      transitionAnimationType === "slide" &&
      currentFile &&
      !isVideoFile(currentFile) &&
      String(currentFile?.type || "").toLowerCase() !== "text" &&
      String(currentFile?.type || "").toLowerCase() !== "pdf" &&
      !/\.txt$/i.test(currentFile?.originalName || currentFile?.name || "") &&
      !/\.pdf$/i.test(currentFile?.originalName || currentFile?.name || "");
    if (currentIsSlideImage) {
      setTransitionBackdrop(null);
      lastRenderSnapshotRef.current = nextSnapshot;
      return;
    }
    if (
      previous &&
      nextSnapshot &&
      previous.uri &&
      previous.uri !== nextSnapshot.uri &&
      !previous.isVideo
    ) {
      setTransitionBackdrop(previous);
      if (transitionBackdropTimerRef.current) {
        clearTimeout(transitionBackdropTimerRef.current);
      }
      transitionBackdropTimerRef.current = setTimeout(() => {
        transitionBackdropTimerRef.current = null;
        setTransitionBackdrop(null);
      }, transitionAnimationType === "slide" ? slideTransitionDuration + 140 : 420);
    }
    lastRenderSnapshotRef.current = nextSnapshot;
  }, [sourceType, currentFile, uri, textContent, transitionAnimationType, slideTransitionDuration, sectionHasVideo]);

  useEffect(() => {
    let cancelled = false;
    if (!isCurrentTextFile) {
      setTextContent("");
      return () => {
        cancelled = true;
      };
    }

    const loadText = async () => {
      try {
        let txt = "";
        if (/^file:\/\//i.test(uri)) {
          const localPath = uri.replace(/^file:\/\//i, "");
          txt = await RNFS.readFile(localPath, "utf8");
        } else {
          const res = await fetch(uri);
          txt = await res.text();
        }
        if (!cancelled) setTextContent(txt || "");
      } catch {
        if (!cancelled) setTextContent("Unable to load text file.");
      }
    };
    loadText();

    return () => {
      cancelled = true;
    };
  }, [isCurrentTextFile, uri, index]);

  useEffect(() => {
    if (typeof onPlaybackChange !== "function") return;
    const section = sectionIndex + 1;
    const sectionSlideMs = getSlideDurationMs();

    if (sourceType !== SOURCE_TYPES.multimedia) {
      onPlaybackChange({
        section,
        sourceType,
        title: sourceUrl || "URL Source",
        uri,
        cacheStatus: "Live",
        itemIndex: 1,
        totalItems: 1,
        itemElapsedMs: 0,
        itemDurationMs: 0,
        playlistElapsedMs: 0,
        playlistTotalMs: 0,
      });
      return;
    }

    if (!files.length) {
      const offline = !server;
      onPlaybackChange({
        section,
        sourceType: "multimedia",
        title: offline ? "Offline - no cached media" : "No media uploaded",
        mediaType: "",
        uri: "",
        cacheStatus: offline ? "Offline" : "Empty",
        itemIndex: 0,
        totalItems: 0,
        itemElapsedMs: 0,
        itemDurationMs: 0,
        playlistElapsedMs: 0,
        playlistTotalMs: 0,
      });
      return;
    }

    const active = files[index];
    if (!active) return;
    const isCached = isLocalPlayableUri(uri);
    const cacheStatus = !uri
      ? ""
      : isCached || isListFullyCached
      ? "Cached"
      : server
      ? "Streaming"
      : "Offline";
    const isVideo = isVideoFile(active);
    const itemDurationMs = Math.max(
      0,
      Math.round(
        isVideo
          ? videoProgressRef.current.durationMs || getEstimatedItemDurationMs(active, sectionSlideMs)
          : getEstimatedItemDurationMs(active, sectionSlideMs)
      )
    );
    const itemElapsedMs = Math.max(
      0,
      Math.min(
        itemDurationMs || Number.MAX_SAFE_INTEGER,
        Math.round(
          isVideo
            ? videoProgressRef.current.positionMs || resumePositionMs || 0
            : Date.now() - lastIndexChangeAtRef.current
        )
      )
    );
    const playlistTotalMs = files.reduce(
      (sum, entry) => sum + getEstimatedItemDurationMs(entry, sectionSlideMs),
      0
    );
    const playlistElapsedMs =
      files
        .slice(0, index)
        .reduce((sum, entry) => sum + getEstimatedItemDurationMs(entry, sectionSlideMs), 0) +
      itemElapsedMs;
    onPlaybackChange({
      section,
      sourceType: "multimedia",
      title: active?.originalName || active?.name || "Unknown media",
      mediaType: active?.type || "",
      uri,
      page: active?.page || 0,
      cacheStatus,
      itemIndex: index + 1,
      totalItems: files.length,
      itemElapsedMs,
      itemDurationMs,
      playlistElapsedMs,
      playlistTotalMs,
      progressOnly: isVideo,
    });
  }, [files, index, sectionIndex, sourceType, sourceUrl, uri, onPlaybackChange, resumePositionMs, playbackClock, server, isListFullyCached, getEstimatedItemDurationMs, getSlideDurationMs]);

  useEffect(() => {
    const resetPdfState = () => {
      pdfPendingSlotRef.current = null;
      pdfPendingUrlRef.current = "";
      setPdfVisibleSlot("a");
      setPdfSlotUrls((prev) => (prev.a || prev.b ? { a: "", b: "" } : prev));
      setPdfSlotLoaded((prev) => (prev.a || prev.b ? { a: false, b: false } : prev));
    };

    if (sourceType !== SOURCE_TYPES.multimedia || !files.length) {
      resetPdfState();
      return;
    }

    const current = files[index];
    const currentIsPdf =
      String(current?.type || "").toLowerCase() === "pdf" ||
      /\.pdf$/i.test(current?.originalName || current?.name || "");
    if (!currentIsPdf) {
      resetPdfState();
      return;
    }
    pdfRetryCountRef.current = 0;

    const currentPdfUrl = buildPdfViewerUrl(uri, Number(current?.page || 1), pdfReloadToken);
    const nextIndex = files.length > 1 ? (index + 1) % files.length : -1;
    const nextFile = nextIndex >= 0 ? files[nextIndex] : null;
    const nextIsPdf =
      !!nextFile &&
      (String(nextFile?.type || "").toLowerCase() === "pdf" ||
        /\.pdf$/i.test(nextFile?.originalName || nextFile?.name || ""));
    const nextPdfUrl =
      nextIsPdf && nextFile?.remoteUrl
        ? buildPdfViewerUrl(
            normalizeMediaUri(String(nextFile.remoteUrl || "")),
            Number(nextFile?.page || 1),
            pdfReloadToken
          )
        : nextIsPdf && server && nextFile?.url
        ? buildPdfViewerUrl(
            (/^https?:\/\//i.test(nextFile.url) ? normalizeMediaUri(nextFile.url) : buildRemoteMediaUri(server, nextFile.url, nextFile?.mtimeMs || mediaVersion)),
            Number(nextFile?.page || 1),
            pdfReloadToken
          )
        : "";

    setPdfSlotUrls((prev) => {
      const activeSlot: "a" | "b" =
        prev.a === currentPdfUrl ? "a" : prev.b === currentPdfUrl ? "b" : pdfVisibleSlot;
      const hiddenSlot: "a" | "b" = activeSlot === "a" ? "b" : "a";
      const nextUrls = { ...prev };
      let changed = false;

      if (nextUrls[activeSlot] !== currentPdfUrl) {
        nextUrls[activeSlot] = currentPdfUrl;
        changed = true;
      }

      if (nextUrls[hiddenSlot] !== nextPdfUrl) {
        nextUrls[hiddenSlot] = nextPdfUrl;
        changed = true;
      }

      pdfDesiredSlotRef.current = activeSlot;
      const shouldSwitchVisible =
        pdfVisibleSlot !== activeSlot && !!pdfSlotLoaded[activeSlot];
      if (shouldSwitchVisible) {
        setPdfVisibleSlot(activeSlot);
      }

      if (nextPdfUrl) {
        pdfPendingSlotRef.current = hiddenSlot;
        pdfPendingUrlRef.current = nextPdfUrl;
      } else {
        pdfPendingSlotRef.current = null;
        pdfPendingUrlRef.current = "";
      }

      if (!changed) return prev;
      return nextUrls;
    });

    setPdfSlotLoaded((prev) => {
      const nextLoaded = {
        a: pdfSlotUrlsRef.current.a === currentPdfUrl ? prev.a : false,
        b: pdfSlotUrlsRef.current.b === currentPdfUrl ? prev.b : false,
      };

      if (nextPdfUrl) {
        if (pdfSlotUrlsRef.current.a === nextPdfUrl) nextLoaded.a = prev.a;
        if (pdfSlotUrlsRef.current.b === nextPdfUrl) nextLoaded.b = prev.b;
      }

      if (nextLoaded.a === prev.a && nextLoaded.b === prev.b) return prev;
      return nextLoaded;
    });
  }, [files, index, uri, sourceType, server, mediaVersion, pdfVisibleSlot, pdfReloadToken, pdfSlotLoaded]);

  const handlePdfLoadEnd = (slot: "a" | "b") => {
    pdfRetryCountRef.current = 0;
    setPdfSlotLoaded((prev) => ({ ...prev, [slot]: true }));
    if (pdfDesiredSlotRef.current === slot) {
      setPdfVisibleSlot(slot);
    }
  };

  const handleImageLoadEnd = (slot: "a" | "b", loadedUri?: string) => {
    if (cloudMode && (!loadedUri || loadedUri !== imageSlotUrlsRef.current[slot])) return;
    if (cloudMode && loadedUri) failedCloudImageUrisRef.current.delete(loadedUri);
    setImageSlotLoaded((prev) => ({ ...prev, [slot]: true }));
    if (imageDesiredSlotRef.current === slot) {
      setImageVisibleSlot(slot);
    }
  };

  const handleImageLoadError = (slot: "a" | "b", failedUri: string) => {
    if (!cloudMode) {
      handleRenderError();
      return;
    }
    if (!failedUri || failedUri !== imageSlotUrlsRef.current[slot]) return;
    if (failedCloudImageUrisRef.current.has(failedUri)) return;
    failedCloudImageUrisRef.current.add(failedUri);
    setImageSlotLoaded((prev) => ({ ...prev, [slot]: false }));
    const failedItem = filesRef.current.find((item) =>
      normalizeMediaUri(String(item?.remoteUrl || "")) === failedUri ||
      normalizeMediaUri(String(item?.streamUrl || "")) === failedUri
    );
    if (typeof onPlaybackError === "function") {
      onPlaybackError({
        section: sectionIndex + 1,
        name: failedItem?.originalName || failedItem?.name || "Image media",
        mediaType: failedItem?.type || "image",
        message: "Image failed to load",
      });
    }
    // A failed preloaded next image must not interrupt the currently visible
    // item. It is skipped at the normal slide boundary. If the active image
    // itself failed, move on so the player never stays on an empty frame.
    if (imageDesiredSlotRef.current === slot) {
      if (filesRef.current.length > 1) goNext();
      else handleRenderError();
    }
  };

  if (sourceType !== SOURCE_TYPES.multimedia) {
    const isTemplateSource = sourceType === SOURCE_TYPES.template;
    const isCloudYoutubeSource = cloudMode && sourceType === SOURCE_TYPES.youtube;
    const isCloudSocialSource = isCloudYoutubeSource;
    const isYoutubeShort = /youtube\.com\/shorts\//i.test(sourceUrl);
    if (!uri && !isTemplateSource) {
      return (
        <View style={styles.center}>
          <Text style={styles.whiteText}>No URL Configured</Text>
        </View>
      );
    }

    return (
      <Animated.View
        style={isCloudSocialSource ? styles.container : [
          styles.container,
          {
            opacity,
            transform: [
              { perspective: 1000 },
              { translateX },
              { translateY },
              { scale },
              {
                rotateY: rotateY.interpolate({
                  inputRange: [-180, 180],
                  outputRange: ["-180deg", "180deg"],
                }),
              },
            ],
          },
        ]}
      >
        <View style={mediaRotateLayerStyle}>
          <WebView
            key={isTemplateSource ? `template-${sectionIndex}-${templateIndex}-${sourceTemplate?.id || ""}` : `url-${sectionIndex}`}
            source={
              isTemplateSource
                ? { html: buildOrderTemplateHtml(sourceTemplate), baseUrl: "https://template.local" }
                : isCloudSocialSource
                ? { html: buildCloudSocialEmbedHtml(uri, isYoutubeShort ? 9 / 16 : 16 / 9, isCloudYoutubeSource && !isYoutubeShort ? "contain" : "cover"), baseUrl: CLOUD_EMBED_APP_ORIGIN }
                : { uri }
            }
            style={styles.media}
            scrollEnabled={!isCloudSocialSource}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            allowsFullscreenVideo
            mediaPlaybackRequiresUserAction={false}
            onError={handleRenderError}
          />
        </View>
      </Animated.View>
    );
  }

  if (!files.length) {
    const qrCode = (NativeModules as any)?.DeviceIdModule?.getQrCodeForCms?.() || "";
    const ipAddress = (NativeModules as any)?.DeviceIdModule?.getTvIpAddress?.() || "";

    // In cloud mode (or USB mode, where the LAN CMS is locked), show simple
    // centered badge without empty text or CMS access info.
    if (cloudMode || config?.__cmsAccessLocked) {
      return (
        <View style={styles.emptyWrap}>
          <View style={styles.emptyBadgeCentered}>
            <Text style={styles.emptyBadgeText}>
              {config?.__cmsAccessLocked ? "USB MODE" : `EMPTY SECTION ${sectionIndex + 1}`}
            </Text>
          </View>
        </View>
      );
    }

    // LAN mode: centered QR + IP + section badge only — no empty text or
    // instructions. Content applies silently in the background.
    return (
      <View style={styles.emptyWrap}>
        <View style={styles.emptyCard}>
          <View style={styles.emptyContentRow}>
            <View style={styles.emptyBadge}>
              <Text style={styles.emptyBadgeText}>SECTION {sectionIndex + 1}</Text>
            </View>
            {qrCode ? (
              <Image source={{ uri: qrCode }} style={styles.qrCode} />
            ) : null}
            {ipAddress ? (
              <Text style={styles.ipText}>{ipAddress}:8080</Text>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  if (!uri && !emergencyVideoUri) {
    if (holdLargeVideo) {
      return (
        <View style={styles.downloadHoldWrap}>
          <ActivityIndicator size="large" color="#7fffd4" />
          <Text style={styles.downloadHoldTitle}>Downloading Video For Smooth Playback</Text>
          <Text style={styles.downloadHoldText}>
            {cacheProgress > 0 ? `Progress: ${Math.round(cacheProgress)}%` : "Starting download..."}
          </Text>
        </View>
      );
    }
    return <View style={styles.container} />;
  }
  const file = currentFile;
  if (!file) {
    return <View style={styles.container} />;
  }
  const fileType = String(file?.type || "").toLowerCase();
  const isVideo = isVideoFile(file);
  const isText =
    fileType === "text" || /\.txt$/i.test(file?.originalName || file?.name || "");
  const isPdf =
    fileType === "pdf" || /\.pdf$/i.test(file?.originalName || file?.name || "");
  const slideImageTrackEnabled =
    !isVideo &&
    !isText &&
    !isPdf &&
    transitionAnimationType === "slide" &&
    !sectionHasVideo &&
    files.length > 1;
  const activeImageSlot = imageVisibleSlot;
  const nextImageSlot: "a" | "b" = activeImageSlot === "a" ? "b" : "a";
  const activeImageUri = imageSlotUrls[activeImageSlot];
  const nextImageUri = imageSlotUrls[nextImageSlot];
  const outerTranslateX = slideImageTrackEnabled ? 0 : translateX;
  const outerTranslateY = slideImageTrackEnabled ? 0 : translateY;
  const uploadTotal = Number(processingCount?.total || 0);
  const uploadDone = Number(processingCount?.uploaded || 0);
  const showProcessingOverlay =
    !!String(processingMessage || "").trim() || (uploadTotal > 0 && uploadDone >= 0);
  const isCached = isLocalPlayableUri(uri);
  const hasLocalFile = !!String(file?.localPath || "").trim();
  const currentPathKey = String(file?.url || "");
  const currentCacheProgress = currentPathKey ? Number(cacheProgressByPath[currentPathKey] || 0) : 0;
  const isMarkedCached =
    isCached ||
    hasLocalFile ||
    isLocalPlayableUri(String(file?.remoteUrl || "")) ||
    currentCacheProgress >= 100;
  const streamingCount = Math.max(0, cacheEligibleTotal - cachedCount);
  const aggregateProgress = cacheEligibleTotal
    ? cacheEligibleFiles.reduce((sum, entry) => {
        const pathKey = String(entry?.url || "");
        const progress = pathKey ? Number(cacheProgressByPath[pathKey] || 0) : 0;
        const hasLocalPath = !!String(entry?.localPath || "").trim();
        const hasLocalUri = isLocalPlayableUri(String(entry?.remoteUrl || ""));
        const cached = hasLocalPath || hasLocalUri || progress >= 100;
        return sum + (cached ? 100 : Math.max(0, Math.min(100, progress)));
      }, 0) / cacheEligibleTotal
    : 0;
  const cacheStatus = !uri
    ? ""
    : sourceType !== SOURCE_TYPES.multimedia
    ? "Live"
    : isCached || (cacheEligibleTotal > 0 && cachedCount >= cacheEligibleTotal)
    ? "Cached"
    : server
    ? "Streaming"
    : "Offline";
  const showCacheBadge = sourceType === SOURCE_TYPES.multimedia && !!cacheStatus;
  const showCacheProgress =
    cacheStatus === "Streaming" && streamingCount > 0 && aggregateProgress > 0 && aggregateProgress < 100;
  const bufferingReason = (() => {
    if (!currentFile || sourceType !== SOURCE_TYPES.multimedia) return "";
    if (isUsbSourceItem(currentFile)) return "Playing from USB.";
    if (!server) return "CMS is offline — network unavailable.";
    if (cacheStatus === "Streaming") return "Internet is slow — video is buffering.";
    if (!uri) return "Video source is not loading.";
    return "Video is buffering.";
  })();
  const effectiveVideoUri =
    isVideo
      ? uri ||
        emergencyVideoUri ||
        normalizeMediaUri(String(file?.remoteUrl || "")) ||
        (!isUsbSourceItem(file) && server && file?.url
          ? (/^https?:\/\//i.test(file.url) ? normalizeMediaUri(file.url) : buildRemoteMediaUri(server, file.url, file?.mtimeMs || mediaVersion))
          : "")
      : "";
  // A number of Android TV decoders do not reliably prepare a second remote
  // source after the first one ends when the same native view is reused.
  // Cloud playlists therefore receive a fresh native player for every item.
  // The LAN key stays exactly as before.
  const videoInstanceKey = cloudMode
    ? `cloud-video-${index}-${currentFileIdentity}-${videoReloadToken}`
    : `video-player-${videoReloadToken}`;

  return (
    <View
      style={styles.container}
      onLayout={(event) => {
        const width = Math.max(1, Math.round(Number(event?.nativeEvent?.layout?.width || 0)));
        const height = Math.max(1, Math.round(Number(event?.nativeEvent?.layout?.height || 0)));
        setContainerLayout((prev) =>
          prev.width === width && prev.height === height ? prev : { width, height }
        );
      }}
    >
      <SlideRendererBackdrop
        transitionBackdrop={transitionBackdrop}
        transitionAnimationType={transitionAnimationType}
        sectionHasVideo={sectionHasVideo}
        transitionDirection={transitionDirection}
        backdropTranslateX={backdropTranslateX}
        backdropTranslateY={backdropTranslateY}
        slideTransitionDuration={slideTransitionDuration}
        styles={styles}
      />
      <Animated.View
        style={[
          styles.fillLayer,
          {
            opacity,
            transform: [
              { perspective: 1000 },
              { translateX: outerTranslateX },
              { translateY: outerTranslateY },
              { scale },
              {
                rotateY: rotateY.interpolate({
                  inputRange: [-180, 180],
                  outputRange: ["-180deg", "180deg"],
                }),
              },
            ],
          },
        ]}
      >
        {showCacheBadge ? (
          <View
            style={[
              styles.cacheBadge,
              cacheStatus === "Offline" ? styles.cacheBadgeOffline : null,
              cacheStatus === "Cached" ? styles.cacheBadgeCached : null,
            ]}
          >
            {cacheStatus === "Streaming" && showCacheProgress ? (
              <View
                style={[
                  styles.cacheBadgeProgress,
                  { width: `${Math.round(aggregateProgress)}%` },
                ]}
              />
            ) : null}
            <View style={styles.cacheBadgeContent}>
              {cacheStatus === "Cached" ? (
                <Animated.View
                  style={[
                    styles.cacheDot,
                    isMarkedCached || isListFullyCached ? styles.cacheDotGreen : styles.cacheDotBlue,
                    { opacity: livePulse },
                  ]}
                />
              ) : (
                <Text style={styles.cacheBadgeText}>
                  {cacheStatus === "Streaming" && cacheEligibleTotal
                    ? `Streaming ${cachedCount}/${cacheEligibleTotal}`
                    : cacheStatus}
                </Text>
              )}
            </View>
          </View>
        ) : null}
        <SlideRendererMediaStage
          showProcessingOverlay={showProcessingOverlay}
          processingMessage={String(processingMessage || "")}
          uploadTotal={uploadTotal}
          uploadDone={uploadDone}
          files={files}
          isVideo={isVideo}
          isPdf={isPdf}
          isText={isText}
          cloudMode={cloudMode}
          cloudImageUri={currentImageUri}
          mediaRotateLayerStyle={mediaRotateLayerStyle}
          styles={styles}
          videoFade={videoFade}
          videoInstanceKey={videoInstanceKey}
          effectiveVideoUri={effectiveVideoUri}
          videoPosterUri={!videoFrameReady ? videoPosterUri : ""}
          resumePositionMs={resumePositionMs}
          mediaResizeMode={mediaResizeMode}
          videoVolume={sectionVideoVolume}
          videoMuted={sectionVideoMuted}
          playerPaused={playerPaused}
          forceLocalRestart={forceLocalRestart}
          pdfReloadToken={pdfReloadToken}
          pdfSlotUrls={pdfSlotUrls}
          pdfVisibleSlot={pdfVisibleSlot}
          imageVisibleSlot={imageVisibleSlot}
          imageSlotUrls={imageSlotUrls}
          slideImageTrackEnabled={slideImageTrackEnabled}
          activeImageUri={activeImageUri}
          nextImageUri={nextImageUri}
          transitionDirection={transitionDirection}
          backdropTranslateX={backdropTranslateX}
          backdropTranslateY={backdropTranslateY}
          slideDistanceX={slideDistanceX}
          slideDistanceY={slideDistanceY}
          nextImageSlot={nextImageSlot}
          textContent={textContent}
          showBufferIndicator={showBufferIndicator}
          videoBuffering={videoBuffering}
          isMarkedCached={isMarkedCached}
          bufferingReason={bufferingReason}
          onVideoEnd={() => {
                if (cloudMode && getMediaStableIdentity(filesRef.current[indexRef.current]) !== getMediaStableIdentity(file)) return;
                videoProgressRef.current = { positionMs: 0, durationMs: 0 };
                setResumePositionMs(0);
                clearSavedPlaybackPosition(file).catch(() => {
                  // ignore
                });
                if (forceLocalRestart) {
                  const localPlayableUri = normalizeMediaUri(String(file?.remoteUrl || ""));
                  if (isLocalPlayableUri(localPlayableUri)) {
                    prepareVideoReloadFromCurrentPosition();
                    pinnedMediaUriRef.current = {
                      identity: getMediaIdentity(file),
                      uri: localPlayableUri,
                    };
                    setUri(localPlayableUri);
                    setVideoReloadToken((prev) => prev + 1);
                  }
                  setForceLocalRestart(false);
                  return;
                }
                if (files.length > 1) {
                  if (cloudMode) {
                    // The cloud player's progress watchdog may already have
                    // queued an advance near the end. Advancing directly from
                    // the native end event avoids leaving this item active if
                    // that timer is cancelled during a cache/list refresh.
                    if (indexRef.current === index) goNext();
                    return;
                  }
                  const nextIndex = (indexRef.current + 1) % filesRef.current.length;
                  const nextFile = filesRef.current[nextIndex];
                  if (nextFile && isVideoFile(nextFile)) {
                    const pathKey = String(nextFile?.url || "");
                    const progress = pathKey ? Number(cacheProgressByPath[pathKey] || 0) : 0;
                    const hasLocalPath = !!String(nextFile?.localPath || "").trim();
                    const hasLocalUri = isLocalPlayableUri(String(nextFile?.remoteUrl || ""));
                    const hasLocal = hasLocalPath || hasLocalUri || progress >= 100;
                    if (!hasLocal && progress < 5 && videoGateLoopRef.current < 2) {
                      videoGateLoopRef.current += 1;
                    }
                  }
                  queuePlaylistAdvance(file);
                }
          }}
          onVideoReady={() => {
                if (cloudMode && getMediaStableIdentity(filesRef.current[indexRef.current]) !== getMediaStableIdentity(file)) return;
                videoRetryCountRef.current = 0;
                videoReadyRef.current = true;
                if (cloudMode) {
                  lastObservedVideoPositionRef.current = Math.max(0, Number(videoProgressRef.current.positionMs || 0));
                  lastObservedVideoProgressAtRef.current = Date.now();
                  const okKey = `video:${getMediaStableIdentity(file)}`;
                  if (!cloudOkReportedRef.current.has(okKey) && typeof onPlaybackSuccessRef.current === "function") {
                    cloudOkReportedRef.current.add(okKey);
                    onPlaybackSuccessRef.current({
                      section: sectionIndex + 1,
                      name: file?.originalName || file?.name || "Video media",
                      mediaType: file?.type || "video",
                    });
                  }
                }
                setVideoBuffering(false);
                setShowBufferIndicator(false);
                if (bufferTimerRef.current) {
                  clearTimeout(bufferTimerRef.current);
                  bufferTimerRef.current = null;
                }
                setDownloadConcurrencyOverride(null);
                if (readyTimeoutRef.current) {
                  clearTimeout(readyTimeoutRef.current);
                  readyTimeoutRef.current = null;
                }
                const fileKey = getMediaStableIdentity(file);
                if (fileKey && videoTransientErrorRef.current[fileKey]) {
                  delete videoTransientErrorRef.current[fileKey];
                }
                if (fileKey && badMediaRef.current[fileKey]) {
                  delete badMediaRef.current[fileKey];
                }
                Animated.timing(videoFade, {
                  toValue: 1,
                  duration: files.length > 1 ? 180 : 0,
                  easing: Easing.out(Easing.cubic),
                  useNativeDriver: true,
                }).start();
          }}
          onVideoProgress={(event) => {
                if (cloudMode && getMediaStableIdentity(filesRef.current[indexRef.current]) !== getMediaStableIdentity(file)) return;
                const positionMs = Math.max(
                  0,
                  Math.round(Number(event?.nativeEvent?.positionMs || 0))
                );
                const durationMs = Math.max(
                  0,
                  Math.round(Number(event?.nativeEvent?.durationMs || 0))
                );
                if (cloudMode && positionMs > 0) setVideoFrameReady(true);
                if (positionMs > lastObservedVideoPositionRef.current + 400) {
                  lastObservedVideoPositionRef.current = positionMs;
                  lastObservedVideoProgressAtRef.current = Date.now();
                  if (cloudMode) {
                    delete cloudVideoStallCountRef.current[getMediaStableIdentity(file)];
                  }
                }
                const identity = getMediaStableIdentity(file);
                const lastStablePosition = Math.max(
                  0,
                  Math.round(Number(lastStableVideoProgressRef.current[identity] || 0))
                );
                const likelyUnexpectedRestart =
                  files.length > 1 &&
                  lastStablePosition > 5000 &&
                  positionMs < 1500 &&
                  lastStablePosition - positionMs > 3000 &&
                  durationMs > Math.max(8000, lastStablePosition + 2000);
                if (likelyUnexpectedRestart) {
                  const recovered = recoverUnexpectedVideoRestart(
                    file,
                    Math.max(0, lastStablePosition - 600)
                  );
                  if (recovered) {
                    return;
                  }
                }
                videoProgressRef.current = { positionMs, durationMs };
                if (positionMs >= lastStablePosition || lastStablePosition - positionMs < 1200) {
                  lastStableVideoProgressRef.current[identity] = positionMs;
                }
                if (durationMs > 1000) {
                  const durationIdentity = getMediaContentIdentity(file);
                  if (durationByIdentityRef.current[durationIdentity] !== durationMs) {
                    durationByIdentityRef.current = {
                      ...durationByIdentityRef.current,
                      [durationIdentity]: durationMs,
                    };
                    persistDurationMap().catch(() => {
                      // ignore persistence errors
                    });
                  }
                }
                setPlaybackClock((prev) => prev + 1);
                savePlaybackProgress(file, positionMs, durationMs).catch(() => {
                  // ignore persistence errors
                });
                if (
                  files.length > 1 &&
                  durationMs > 1500 &&
                  positionMs >= Math.max(0, durationMs - 500)
                ) {
                  queuePlaylistAdvance(file);
                }
          }}
          onVideoBuffering={(event) => {
                if (cloudMode && getMediaStableIdentity(filesRef.current[indexRef.current]) !== getMediaStableIdentity(file)) return;
                const buffering = !!event?.nativeEvent?.buffering;
                const localUri = normalizeMediaUri(String(file?.remoteUrl || ""));
                const hasLocalPlayable = isLocalPlayableUri(localUri) || isLocalPlayableUri(uri);
                if (hasLocalPlayable) {
                  if (buffering && /^https?:\/\//i.test(String(uri || "")) && isLocalPlayableUri(localUri)) {
                    // Never swap the active source during buffering. Use cached/local on next load only.
                    setForceLocalRestart(false);
                  }
                  setVideoBuffering(false);
                  setShowBufferIndicator(false);
                  if (bufferTimerRef.current) {
                    clearTimeout(bufferTimerRef.current);
                    bufferTimerRef.current = null;
                  }
                  setDownloadConcurrencyOverride(null);
                  return;
                }
                setVideoBuffering(buffering);
                if (buffering) {
                  setDownloadConcurrencyOverride(1);
                  if (!bufferTimerRef.current) {
                    bufferTimerRef.current = setTimeout(() => {
                      bufferTimerRef.current = null;
                      setShowBufferIndicator(true);
                    }, 2500);
                  }
                } else {
                  if (bufferTimerRef.current) {
                    clearTimeout(bufferTimerRef.current);
                    bufferTimerRef.current = null;
                  }
                  setShowBufferIndicator(false);
                  setDownloadConcurrencyOverride(null);
                }
          }}
          onRenderError={cloudMode
            ? () => {
                if (getMediaStableIdentity(filesRef.current[indexRef.current]) !== getMediaStableIdentity(file)) return;
                if (isVideoFile(file)) setVideoFrameReady(false);
                handleRenderError();
              }
            : handleRenderError}
          onPdfLoadEnd={handlePdfLoadEnd}
          onPdfError={handlePdfError}
          onImageLoadEnd={handleImageLoadEnd}
          onImageLoadError={handleImageLoadError}
          onCloudImageLoad={handleCloudImageLoad}
          onCloudImageError={handleCloudImageError}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000000", overflow: "hidden" },
  media: { width: "100%", height: "100%", backgroundColor: "#000000" },
  videoSurface: { backgroundColor: "#000000" },
  absoluteLayer: { position: "absolute" },
  fillLayer: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
  },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  textWrap: { backgroundColor: "#0b0f14" },
  textContentWrap: { padding: 20 },
  textContent: {
    color: "#e8f2ff",
    fontSize: 24,
    lineHeight: 34,
  },
  processingWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    backgroundColor: "#05080d",
  },
  downloadHoldWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    backgroundColor: "#0b0f14",
  },
  downloadHoldTitle: {
    marginTop: 16,
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
  downloadHoldText: {
    marginTop: 8,
    color: "rgba(210, 222, 236, 0.85)",
    fontSize: 14,
    textAlign: "center",
  },
  processingTitle: {
    color: "#ffffff",
    fontSize: 28,
    fontWeight: "700",
    marginBottom: 12,
    textAlign: "center",
  },
  processingText: {
    color: "#b9d2ea",
    fontSize: 20,
    lineHeight: 30,
    textAlign: "center",
  },
  processingCountText: {
    marginTop: 10,
    color: "rgba(185, 210, 234, 0.85)",
    fontSize: 16,
    textAlign: "center",
  },
  bufferOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  bufferRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: "rgba(140, 255, 230, 0.45)",
    borderTopColor: "rgba(130, 220, 255, 0.95)",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(8, 16, 22, 0.2)",
  },
  bufferHint: {
    marginTop: 6,
    color: "rgba(255, 255, 255, 0.75)",
    fontSize: 10,
    textAlign: "center",
  },
  pdfLayer: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
  },
  imageLayer: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
  },
  pdfVisible: {
    opacity: 1,
  },
  pdfHidden: {
    opacity: 0,
  },
  imageVisible: {
    opacity: 1,
  },
  imageHidden: {
    opacity: 0,
  },
  imageTrack: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
  },
  imageTrackItem: {
    position: "absolute",
    left: 0,
    top: 0,
    width: "100%",
    height: "100%",
  },
  imageTrackCurrent: {
    zIndex: 1,
  },
  transitionBackdrop: {
    zIndex: 0,
  },
  cacheBadge: {
    display: "none",
    position: "absolute",
    top: 6,
    right: 8,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(10, 20, 30, 0.32)",
    borderWidth: 1,
    borderColor: "rgba(120, 200, 255, 0.18)",
    zIndex: 6,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
    overflow: "hidden",
  },
  cacheBadgeOffline: {
    backgroundColor: "rgba(140, 20, 30, 0.45)",
    borderColor: "rgba(255, 160, 160, 0.35)",
  },
  cacheBadgeCached: {
    backgroundColor: "#000000",
    borderColor: "#000000",
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    width: 11,
    height: 11,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  cacheBadgeProgress: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 190, 255, 0.45)",
  },
  cacheBadgeContent: {
    position: "relative",
    zIndex: 2,
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  cacheBadgeText: {
    color: "rgba(233, 246, 255, 0.95)",
    fontSize: 7,
    fontWeight: "800",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  cacheDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginVertical: 0,
    marginLeft: 0,
    marginRight: 0,
    alignSelf: "center",
    display: "none",
  },
  cacheDotBlue: {
    backgroundColor: "rgba(90, 180, 255, 0.95)",
  },
  cacheDotGreen: {
    backgroundColor: "rgba(80, 220, 120, 0.98)",
    display: "none",
  },
  cacheProgressFill: {
    height: 3,
    borderRadius: 999,
    backgroundColor: "#7fffd4",
  },
  emptyWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    backgroundColor: "#000000",
  },
  emptyCard: {
    width: "85%",
    maxWidth: 420,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(120, 190, 231, 0.25)",
    backgroundColor: "#0f1720",
    paddingHorizontal: 20,
    paddingVertical: 20,
  },
  emptyContentRow: {
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    gap: 12,
  },
  qrCode: {
    width: 100,
    height: 100,
    resizeMode: "contain" as const,
    // QR needs a white quiet zone to scan — keep it light even on the dark card.
    backgroundColor: "#ffffff",
    borderRadius: 8,
    padding: 4,
  },
  ipText: {
    marginTop: 6,
    color: "#e8f1f8",
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  emptyBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(62, 188, 255, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(120, 220, 255, 0.5)",
  },
  emptyBadgeCentered: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "rgba(62, 188, 255, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(120, 220, 255, 0.5)",
    alignSelf: "center",
  },
  emptyBadgeText: {
    color: "#7fd4ff",
    fontSize: 9,
    letterSpacing: 0.9,
    fontWeight: "700",
  },
  whiteText: {
    color: "#fff",
  },
});
