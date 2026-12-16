import {
  AudioSample,
  AudioSampleSource,
  BlobSource,
  BufferSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  WEBM,
  canEncodeAudio,
  canEncodeVideo,
  type WrappedCanvas,
} from 'mediabunny';
import softwareEncoderUrl from 'h264-mp4-encoder/embuild/dist/h264-mp4-encoder.web.js?url';
import aacEncoderWorkerUrl from '../node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js?url';
import { createExportLifecycle, type ExportLifecycle, type ExportStage } from './exportLifecycle';
import { fitWholePhoto } from './photoFraming';

export const WIDTH = 720;
export const HEIGHT = 1280;
export const DURATION = 15;
export const MAX_CLIP_DURATION = 30;
export const DEFAULT_MEMORY_HEADING = 'A moment from 2026';
const MIN_MEMORY_DURATION = 3;
const FRAME_RATE = 30;
const CLIP_LOAD_TIMEOUT = 10_000;
const PREVIEW_SCALE = 0.5;
const SCENE_FADE_IN = 0.28;
const SCENE_FADE_OUT = 0.22;
const LIGHT_LEAK_DURATION = 0.9;
const HIGHLIGHT_OPEN_DURATION = 1.6;
const HIGHLIGHT_CUT_DURATION = 0.32;
const MOSAIC_ENTER_DURATION = 0.4;
const MOSAIC_ZOOM_DURATION = 1.05;
const MOSAIC_TILE_WIDTH = 300;
const MOSAIC_TILE_HEIGHT = MOSAIC_TILE_WIDTH * HEIGHT / WIDTH;
const MOSAIC_TILE_GAP = 18;
const BITRATE = 3_500_000;
const MUSIC_BITRATE = 128_000;
const AAC_FRAME_SAMPLES = 1024;
const AUDIO_CHUNK_FRAMES = AAC_FRAME_SAMPLES * 16;

class ClipReadError extends Error {}

export type Look = 'original' | 'warm' | 'mono';
export type MotionEffect = 'highlight-reel' | 'fade' | 'zoom' | 'light-leak';

type ClipMedia = { kind: 'video'; src: File | string };
type ImageMedia = { kind: 'image' | 'screenshot'; src: File | string };
type Media = ClipMedia | ImageMedia;

export type Scene = {
  prompt: string;
  caption: string;
  media?: Media;
};

export type PreparedRecap = {
  duration: number;
  render(canvas: HTMLCanvasElement, timeSeconds: number, look: Look, mode?: RenderMode, effect?: MotionEffect): Promise<void>;
  release(canvas: HTMLCanvasElement): void;
  dispose(): void;
};

type RenderMode = 'export' | 'preview' | 'playback';

type PreparedImage = {
  kind: 'image' | 'screenshot';
  canvas: HTMLCanvasElement;
  backdrop?: HTMLCanvasElement;
};

type ClipFrame = HTMLCanvasElement | OffscreenCanvas | HTMLVideoElement;
type ClipDecoder = {
  frameAt(canvas: HTMLCanvasElement, seconds: number): Promise<ClipFrame | undefined>;
  release(canvas: HTMLCanvasElement): void;
  dispose(): void;
};
type PreparedClip = ClipDecoder & {
  kind: 'video';
  duration: number;
  playFrameAt(canvas: HTMLCanvasElement, seconds: number): Promise<ClipFrame | null | undefined>;
  pause(canvas: HTMLCanvasElement): void;
};

type PreparedScene = Omit<Scene, 'media'> & { media?: PreparedImage | PreparedClip };
type TimedPhoto = { photo: PreparedImage; start: number; end: number };
type MosaicTile = { photo: PreparedImage; x: number; y: number };
type PreparedMosaic = { zoomStart: number; tiles: MosaicTile[]; focus: MosaicTile };
type MosaicFrame = { mosaic: PreparedMosaic; time: number };

const styles = {
  original: { background: '#202052', foreground: '#f8f5e8', accent: '#e7ff5d', mat: '#2a2a64' },
  warm: { background: '#4a302b', foreground: '#fff0d6', accent: '#ffbd83', mat: '#67483c' },
  mono: { background: '#212122', foreground: '#f6f5ed', accent: '#e1dfd3', mat: '#373738' },
} satisfies Record<Look, Record<string, string>>;

function getContext(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('This browser couldn’t open the video canvas.');
  return context;
}

async function prepareImage(
  media: ImageMedia,
  signal?: AbortSignal,
): Promise<PreparedImage> {
  const src = typeof media.src === 'string' ? media.src : URL.createObjectURL(media.src);
  const image = new Image();
  image.src = src;

  try {
    await image.decode();
    signal?.throwIfAborted();

    const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser couldn’t open the image canvas.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const fit = fitWholePhoto(media.kind, image.naturalWidth, image.naturalHeight);
    const backdrop = fit ? preparePhotoBackdrop(canvas) : undefined;
    return { kind: media.kind, canvas, backdrop };
  } catch {
    signal?.throwIfAborted();
    throw new Error('This image couldn’t be opened. Try a JPG or PNG.');
  } finally {
    if (typeof media.src !== 'string') URL.revokeObjectURL(src);
  }
}

type ClipReader = {
  iterator: ReturnType<CanvasSink['canvases']>;
  current?: WrappedCanvas;
  pending?: WrappedCanvas;
  lastTime: number;
  done: boolean;
};

async function prepareWebCodecsClip(
  file: Blob,
  signal?: AbortSignal,
): Promise<{ duration?: number; decoder?: ClipDecoder }> {
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA], source: new BlobSource(file) });
  let duration: number | undefined;
  let retained = false;

  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return {};
    const [start, metadataEnd] = await Promise.all([
      track.getFirstTimestamp(),
      track.getDurationFromMetadata({ skipLiveWait: true }),
    ]);
    // Smaller clips need accurate packet bounds, including WebM without duration metadata.
    const end = metadataEnd !== null && metadataEnd - start >= MAX_CLIP_DURATION
      ? metadataEnd
      : await track.computeDurationOrNull({ skipLiveWait: true }).catch(() => metadataEnd);
    signal?.throwIfAborted();
    if (end !== null && Number.isFinite(end) && end > start) duration = Math.min(end - start, MAX_CLIP_DURATION);
    if (duration === undefined || !(await track.canDecode())) return { duration };

    const [width, height] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()]);
    signal?.throwIfAborted();
    const clipDuration = duration;

    const scale = Math.min(1, 1080 / Math.max(width, height));
    // Reserve canvases for the current frame, the lookahead frame, and the decoder.
    const sinkOptions = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      fit: 'contain' as const,
      poolSize: 3,
    };
    const readers = new Map<HTMLCanvasElement, ClipReader>();

    function release(canvas: HTMLCanvasElement) {
      const reader = readers.get(canvas);
      if (!reader) return;
      readers.delete(canvas);
      void reader.iterator.return().catch(() => undefined);
    }

    const decoder: ClipDecoder = {
      async frameAt(canvas, seconds) {
        const time = start + Math.min(seconds, Math.max(0, clipDuration - 0.001));
        let reader = readers.get(canvas);

        if (!reader || time < reader.lastTime) {
          release(canvas);
          reader = {
            iterator: new CanvasSink(track, sinkOptions).canvases(start, start + clipDuration),
            lastTime: start,
            done: false,
          };
          readers.set(canvas, reader);
        }

        while (!reader.done && (!reader.pending || reader.pending.timestamp <= time)) {
          reader.current = reader.pending || reader.current;
          const result = await reader.iterator.next();
          reader.done = Boolean(result.done);
          reader.pending = result.done ? undefined : result.value;
        }

        reader.lastTime = time;
        return (reader.current || reader.pending)?.canvas;
      },
      release,
      dispose() {
        for (const canvas of readers.keys()) release(canvas);
        input.dispose();
      },
    };
    retained = true;
    return { decoder, duration };
  } catch {
    signal?.throwIfAborted();
    return { duration };
  } finally {
    if (!retained) input.dispose();
  }
}

type NativeClipReader = {
  video: HTMLVideoElement;
  controller: AbortController;
  ready: Promise<void>;
  lastTime?: number;
  playback?: { started: boolean; lastCorrection: number; error?: unknown };
};

function waitForVideo(
  video: HTMLVideoElement,
  events: string[],
  ready: () => boolean,
  start: () => void,
  signal: AbortSignal,
) {
  signal.throwIfAborted();

  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error('Video did not load or seek in time.')), CLIP_LOAD_TIMEOUT);

    function finish(error?: unknown) {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      video.removeEventListener('error', check);
      for (const event of events) video.removeEventListener(event, check);
      if (error) reject(error);
      else resolve();
    }

    function check() {
      if (video.error) finish(new Error(video.error.message || 'Video could not be decoded.'));
      else if (ready()) finish();
    }

    function onAbort() {
      finish(signal.reason);
    }

    for (const event of events) video.addEventListener(event, check);
    video.addEventListener('error', check);
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      start();
      check();
    } catch (error) {
      finish(error);
    }
  });
}

function nativeVideoBounds(video: HTMLVideoElement) {
  const ranges = video.seekable;
  const start = ranges.length ? ranges.start(0) : 0;
  const end = ranges.length ? Math.min(video.duration, ranges.end(ranges.length - 1)) : video.duration;
  return { start, end };
}

function nativeLastFrameTime(start: number, end: number, limit: number) {
  return Math.max(start, Math.min(end, start + limit) - 0.001);
}

async function readNativeFrame(reader: NativeClipReader, seconds: number, limit = MAX_CLIP_DURATION) {
  const { video, controller } = reader;
  await reader.ready;
  controller.signal.throwIfAborted();

  const { start, end } = nativeVideoBounds(video);
  const lastFrameTime = nativeLastFrameTime(start, end, limit);
  const time = Math.min(lastFrameTime, start + Math.max(0, seconds));
  const frameReady = () => !video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;

  if (reader.lastTime !== time || !frameReady()) {
    if (Math.abs(video.currentTime - time) > 0.0005 || !frameReady()) {
      await waitForVideo(video, ['seeked', 'loadeddata', 'canplay'], frameReady, () => {
        video.currentTime = time;
      }, controller.signal);
    }
    reader.lastTime = time;
  }

  return video;
}

function pauseNativePlayback(reader: NativeClipReader) {
  if (!reader.playback) return;
  reader.playback = undefined;
  reader.lastTime = undefined;
  reader.video.pause();
}

async function readPlayingFrame(reader: NativeClipReader, seconds: number, limit: number) {
  const playback = reader.playback ??= { started: false, lastCorrection: -Infinity };
  const { video, controller } = reader;
  await reader.ready;
  controller.signal.throwIfAborted();
  if (reader.playback !== playback) return null;
  if (playback.error) throw playback.error;
  if (video.error) throw new Error(video.error.message || 'Video could not be decoded.');

  const { start, end } = nativeVideoBounds(video);
  const lastFrameTime = nativeLastFrameTime(start, end, limit);
  const target = Math.min(lastFrameTime, start + seconds);

  if (target >= lastFrameTime) {
    // Let short clips hold their final frame for the rest of the scene.
    if (playback.started) pauseNativePlayback(reader);
    else reader.playback = undefined;
    return readNativeFrame(reader, seconds, limit);
  }

  if (!playback.started) {
    await readNativeFrame(reader, seconds, limit);
    if (reader.playback !== playback) return null;
    playback.started = true;
    playback.lastCorrection = performance.now();
    void video.play().catch((error: unknown) => {
      if (reader.playback === playback) playback.error = error;
    });
  } else if (!video.seeking && performance.now() - playback.lastCorrection >= 900 &&
      Math.abs(video.currentTime - target) >= 0.4) {
    video.currentTime = target;
    playback.lastCorrection = performance.now();
  }

  return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA ? video : null;
}

function prepareBrowserClip(file: Blob) {
  const url = URL.createObjectURL(file);
  const readers = new Map<HTMLCanvasElement, NativeClipReader>();
  let probe: NativeClipReader | undefined;

  function createReader() {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    const controller = new AbortController();
    const ready = waitForVideo(video, ['loadedmetadata'], () => video.readyState >= HTMLMediaElement.HAVE_METADATA,
      () => { video.src = url; }, controller.signal).then(() => {
      if (!video.videoWidth || !video.videoHeight || Number.isNaN(video.duration) || video.duration <= 0) {
        throw new Error('This file does not contain video frames.');
      }
    });
    return { video, controller, ready };
  }

  function closeReader(reader: NativeClipReader) {
    pauseNativePlayback(reader);
    reader.controller.abort();
    reader.video.removeAttribute('src');
    reader.video.load();
  }

  function release(canvas: HTMLCanvasElement) {
    const reader = readers.get(canvas);
    if (reader) closeReader(reader);
    readers.delete(canvas);
  }

  function getReader(canvas: HTMLCanvasElement) {
    let reader = readers.get(canvas);
    if (!reader) {
      reader = probe ?? createReader();
      probe = undefined;
      readers.set(canvas, reader);
    }
    return reader;
  }

  return {
    async verify(signal?: AbortSignal) {
      signal?.throwIfAborted();
      const reader = createReader();
      const onAbort = () => closeReader(reader);
      probe = reader;
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const video = await readNativeFrame(reader, 0);
        const { start, end } = nativeVideoBounds(video);
        if (Number.isFinite(end) && end > start) return Math.min(end - start, MAX_CLIP_DURATION);
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },
    async frameAt(canvas: HTMLCanvasElement, seconds: number) {
      const reader = getReader(canvas);
      pauseNativePlayback(reader);
      return readNativeFrame(reader, seconds);
    },
    playFrameAt(canvas: HTMLCanvasElement, seconds: number, limit: number) {
      return readPlayingFrame(getReader(canvas), seconds, limit);
    },
    pause(canvas: HTMLCanvasElement) {
      const reader = readers.get(canvas);
      if (reader) pauseNativePlayback(reader);
    },
    release,
    dispose() {
      if (probe) closeReader(probe);
      probe = undefined;
      for (const canvas of readers.keys()) release(canvas);
      URL.revokeObjectURL(url);
    },
  };
}

async function prepareClip(src: ClipMedia['src'], signal?: AbortSignal): Promise<PreparedClip> {
  const file = typeof src === 'string' ? await (await fetch(src, { signal })).blob() : src;
  const { decoder: fast, duration: trackDuration } = await prepareWebCodecsClip(file, signal);
  let duration = trackDuration;
  let browser: ReturnType<typeof prepareBrowserClip> | undefined;

  if (!fast) {
    signal?.throwIfAborted();
    browser = prepareBrowserClip(file);
    try {
      const nativeDuration = await browser.verify(signal);
      duration ??= nativeDuration;
    } catch (error) {
      browser.dispose();
      signal?.throwIfAborted();
      throw new Error('This clip couldn’t be opened. Try a short MP4 or use a photo.', { cause: error });
    }
  }

  const nativeTargets = new WeakSet<HTMLCanvasElement>();
  const blockedPlayback = new WeakSet<HTMLCanvasElement>();
  const fallbackFrameTimes = new WeakMap<HTMLCanvasElement, number>();
  const requests = new WeakMap<HTMLCanvasElement, symbol>();
  let disposed = false;

  const clip: PreparedClip = {
    kind: 'video',
    duration: duration ?? 0,
    async frameAt(canvas, seconds) {
      if (disposed) throw new DOMException('Clip closed.', 'AbortError');
      const request = Symbol();
      requests.set(canvas, request);
      if (fast && !nativeTargets.has(canvas)) {
        try {
          const frame = await fast.frameAt(canvas, seconds);
          if (frame) return frame;
        } catch {
          // The operating system’s video player may support clips WebCodecs rejects.
        }

        signal?.throwIfAborted();
        if (disposed || requests.get(canvas) !== request) throw new DOMException('Clip closed.', 'AbortError');
        fast.release(canvas);
        nativeTargets.add(canvas);
      }

      browser ??= prepareBrowserClip(file);
      const time = duration ? Math.min(seconds, Math.max(0, duration - 0.001)) : seconds;
      return browser.frameAt(canvas, time);
    },
    async playFrameAt(canvas, seconds) {
      if (disposed) throw new DOMException('Clip closed.', 'AbortError');
      if (!blockedPlayback.has(canvas)) {
        const request = Symbol();
        requests.set(canvas, request);
        browser ??= prepareBrowserClip(file);
        try {
          return await browser.playFrameAt(canvas, seconds, duration || MAX_CLIP_DURATION);
        } catch {
          signal?.throwIfAborted();
          if (disposed || requests.get(canvas) !== request) throw new DOMException('Clip closed.', 'AbortError');
          browser.pause(canvas);
          blockedPlayback.add(canvas);
        }
      }

      // Some browsers block inline playback or only support the WebCodecs decoder.
      const time = performance.now();
      const previous = fallbackFrameTimes.get(canvas) ?? -Infinity;
      if (time - previous < 100) return null;
      fallbackFrameTimes.set(canvas, time);
      return clip.frameAt(canvas, seconds);
    },
    pause(canvas) {
      browser?.pause(canvas);
      fallbackFrameTimes.delete(canvas);
    },
    release(canvas) {
      requests.delete(canvas);
      fast?.release(canvas);
      browser?.release(canvas);
    },
    dispose() {
      disposed = true;
      fast?.dispose();
      browser?.dispose();
    },
  };
  return clip;
}

function fitMedia(
  context: CanvasRenderingContext2D,
  source: ClipFrame,
  x: number,
  y: number,
  width: number,
  height: number,
  contain: boolean,
) {
  const sourceWidth = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const sourceHeight = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  const scale = contain
    ? Math.min(width / sourceWidth, height / sourceHeight)
    : Math.max(width / sourceWidth, height / sourceHeight);
  const fittedWidth = sourceWidth * scale;
  const fittedHeight = sourceHeight * scale;
  context.drawImage(source, x + (width - fittedWidth) / 2, y + (height - fittedHeight) / 2,
    fittedWidth, fittedHeight);
}

function wrapLines(context: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = '';

  for (const word of text.trim().split(/\s+/u)) {
    const combined = line ? `${line} ${word}` : word;
    if (context.measureText(combined).width <= width) {
      line = combined;
      continue;
    }

    if (line) lines.push(line);
    line = '';
    for (const character of word) {
      if (line && context.measureText(line + character).width > width) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
  }

  if (line) lines.push(line);
  return lines;
}

function preparePhotoBackdrop(source: HTMLCanvasElement) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH / 4;
  canvas.height = HEIGHT / 4;
  const context = getContext(canvas);
  // Pre-render the blurred crop once so each export frame can reuse it.
  context.filter = 'blur(7px)';
  fitMedia(context, source, -16, -16, canvas.width + 32, canvas.height + 32, false);
  return canvas;
}

function drawLightLeak(context: CanvasRenderingContext2D, time: number, sceneIndex: number) {
  const progress = time / LIGHT_LEAK_DURATION;
  const x = sceneIndex % 2 === 0 ? 0 : WIDTH;
  const y = HEIGHT * 0.36;
  const glow = context.createRadialGradient(x, y, 0, x, y, WIDTH * 1.05);
  glow.addColorStop(0, 'rgba(255, 185, 134, 0.46)');
  glow.addColorStop(0.45, 'rgba(233, 111, 89, 0.16)');
  glow.addColorStop(1, 'rgba(233, 111, 89, 0)');
  context.save();
  context.globalAlpha *= (1 - progress) ** 2;
  context.fillStyle = glow;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.restore();
}

function applyPhotoLook(context: CanvasRenderingContext2D, look: Look) {
  if (look === 'original') return;
  context.globalCompositeOperation = look === 'mono' ? 'saturation' : 'source-over';
  context.fillStyle = look === 'mono' ? '#888' : 'rgb(228 118 62 / 17%)';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.globalCompositeOperation = 'source-over';
}

function drawSceneBackground(context: CanvasRenderingContext2D, look: Look) {
  const style = styles[look];
  const background = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
  background.addColorStop(0, style.mat);
  background.addColorStop(0.64, style.background);
  background.addColorStop(1, '#171321');
  context.fillStyle = background;
  context.fillRect(0, 0, WIDTH, HEIGHT);
}

function drawFramedMedia(
  context: CanvasRenderingContext2D,
  media: ClipFrame,
  backdrop?: HTMLCanvasElement,
  zoom = 0,
) {
  fitMedia(context, backdrop ?? media, -WIDTH * zoom / 2, -HEIGHT * zoom / 2,
    WIDTH * (1 + zoom), HEIGHT * (1 + zoom), false);
  if (backdrop) {
    context.fillStyle = 'rgb(17 13 27 / 46%)';
    context.fillRect(0, 0, WIDTH, HEIGHT);
    fitMedia(context, media, 36, 138, WIDTH - 72, 818, true);
  }
}

function drawMediaScrim(context: CanvasRenderingContext2D) {
  const overlay = context.createLinearGradient(0, 0, 0, HEIGHT);
  overlay.addColorStop(0, 'rgb(17 13 27 / 63%)');
  overlay.addColorStop(0.25, 'rgb(17 13 27 / 0%)');
  overlay.addColorStop(0.53, 'rgb(17 13 27 / 0%)');
  overlay.addColorStop(0.78, 'rgb(17 13 27 / 51%)');
  overlay.addColorStop(1, 'rgb(17 13 27 / 95%)');
  context.fillStyle = overlay;
  context.fillRect(0, 0, WIDTH, HEIGHT);
}

function smoothstep(progress: number) {
  return progress * progress * (3 - 2 * progress);
}

function prepareMosaic(photos: readonly TimedPhoto[], midpoint: number): PreparedMosaic | undefined {
  if (photos.length < 2) return;

  // Find the nearest point where the target photo has room to fill the frame before the next cut.
  let selection: { index: number; zoomStart: number } | undefined;
  for (const [index, { start, end }] of photos.entries()) {
    const earliest = start === 0 ? HIGHLIGHT_OPEN_DURATION + MOSAIC_ENTER_DURATION : start;
    const latest = end - MOSAIC_ZOOM_DURATION - SCENE_FADE_OUT;
    if (earliest > latest) continue;
    const zoomStart = Math.max(earliest, Math.min(midpoint, latest));
    if (!selection || Math.abs(zoomStart - midpoint) < Math.abs(selection.zoomStart - midpoint)) {
      selection = { index, zoomStart };
    }
  }
  if (!selection) return;

  const first = Math.max(0, Math.min(selection.index - 1, photos.length - 4));
  const selected = photos.slice(first, first + 4);
  const rows = Math.ceil(selected.length / 2);
  const gridHeight = rows * MOSAIC_TILE_HEIGHT + (rows - 1) * MOSAIC_TILE_GAP;
  const tiles = selected.map(({ photo }, index) => {
    const row = Math.floor(index / 2);
    const columns = Math.min(2, selected.length - row * 2);
    const rowWidth = columns * MOSAIC_TILE_WIDTH + (columns - 1) * MOSAIC_TILE_GAP;
    return {
      photo,
      x: (WIDTH - rowWidth) / 2 + (index % 2) * (MOSAIC_TILE_WIDTH + MOSAIC_TILE_GAP),
      y: (HEIGHT - gridHeight) / 2 + row * (MOSAIC_TILE_HEIGHT + MOSAIC_TILE_GAP),
    };
  });
  return { zoomStart: selection.zoomStart, tiles, focus: tiles[selection.index - first] };
}

function drawMosaic(context: CanvasRenderingContext2D, { mosaic, time }: MosaicFrame, look: Look) {
  const ease = smoothstep(Math.max(0, time / MOSAIC_ZOOM_DURATION));
  const finalScale = WIDTH / MOSAIC_TILE_WIDTH;
  const scale = 1 + (finalScale - 1) * ease;
  const offsetX = -mosaic.focus.x * finalScale * ease;
  const offsetY = -mosaic.focus.y * finalScale * ease;
  const width = MOSAIC_TILE_WIDTH * scale;
  const height = MOSAIC_TILE_HEIGHT * scale;

  context.save();
  if (time < 0) context.globalAlpha = smoothstep(1 + time / MOSAIC_ENTER_DURATION);
  context.fillStyle = styles[look].mat;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  for (const { photo, x, y } of mosaic.tiles) {
    const left = x * scale + offsetX;
    const top = y * scale + offsetY;
    if (left >= WIDTH || top >= HEIGHT || left + width <= 0 || top + height <= 0) continue;
    context.save();
    context.translate(left, top);
    context.scale(width / WIDTH, width / WIDTH);
    context.beginPath();
    context.roundRect(0, 0, WIDTH, HEIGHT, 24 * (1 - ease));
    context.clip();
    drawSceneBackground(context, look);
    drawFramedMedia(context, photo.canvas, photo.backdrop);
    applyPhotoLook(context, look);
    context.restore();
  }

  // The last zoom frame uses exactly the same photo framing as the regular scene.
  drawMediaScrim(context);
  context.restore();
}

function drawHighlightOpening(
  context: CanvasRenderingContext2D,
  look: Look,
  time: number,
  edge: number,
  sceneCount: number,
  photos: readonly HTMLCanvasElement[],
) {
  const style = styles[look];
  const opacity = Math.min(1, (HIGHLIGHT_OPEN_DURATION - time) / 0.38);
  const rise = 14 * (1 - Math.min(1, time / 0.45)) ** 3;
  context.save();
  context.globalAlpha = opacity;

  const scrim = context.createLinearGradient(0, 145, 0, 708);
  scrim.addColorStop(0, 'rgb(17 13 27 / 80%)');
  scrim.addColorStop(0.54, 'rgb(17 13 27 / 66%)');
  scrim.addColorStop(1, 'rgb(17 13 27 / 0%)');
  context.fillStyle = scrim;
  context.fillRect(0, 0, WIDTH, 708);

  context.fillStyle = style.accent;
  context.font = '800 172px system-ui, sans-serif';
  context.fillText('2026', edge - 9, 200 + rise);
  context.fillStyle = style.foreground;
  context.font = '600 32px system-ui, sans-serif';
  context.fillText(sceneCount === 1 ? '1 memory' : `${sceneCount} memories`, edge, 402 + rise);

  if (photos.length > 1) {
    photos.forEach((photo, index) => {
      const reveal = Math.max(0, Math.min(1, (time + 0.12 - index * 0.07) / 0.28));
      const x = edge + index * 163;
      const y = 470 + index * 10 + 23 * (1 - reveal) ** 2;
      context.save();
      context.globalAlpha *= reveal;
      context.beginPath();
      context.roundRect(x, y, 148, 150, 12);
      context.clip();
      fitMedia(context, photo, x, y, 148, 150, false);
      applyPhotoLook(context, look);
      context.strokeStyle = style.foreground;
      context.lineWidth = 3;
      context.stroke();
      context.restore();
    });
  }

  context.restore();
}

function drawHighlightCut(context: CanvasRenderingContext2D, accent: string, time: number, edge: number) {
  const progress = time / HIGHLIGHT_CUT_DURATION;
  const width = (WIDTH - edge * 2) * (1 - (1 - progress) ** 3);
  context.save();
  context.globalAlpha = 1 - progress;
  context.fillStyle = accent;
  context.fillRect(edge, 115, width, 4);
  context.restore();
}

function drawScene(
  context: CanvasRenderingContext2D,
  scene: PreparedScene,
  media: ClipFrame | undefined,
  look: Look,
  effect: MotionEffect,
  time: number,
  sceneDuration: number,
  sceneIndex: number,
  sceneCount: number,
  openingPhotos: readonly HTMLCanvasElement[],
  mosaicFrame?: MosaicFrame,
) {
  const style = styles[look];
  const edge = 58;
  const contentWidth = WIDTH - 2 * edge;
  const highlight = effect === 'highlight-reel';
  const opening = highlight && sceneIndex === 0 && time < HIGHLIGHT_OPEN_DURATION;
  const entry = sceneIndex === 0 ? 1 : Math.min(1, time / SCENE_FADE_IN);
  const exit = sceneIndex === sceneCount - 1 ? 1 : Math.min(1, (sceneDuration - time) / SCENE_FADE_OUT);
  const opacity = Math.max(0, Math.min(entry, exit));
  const mediaOpacity = highlight ? 0.68 + opacity * 0.32 : opacity;

  drawSceneBackground(context, look);
  if (media && (!mosaicFrame || mosaicFrame.time < 0)) {
    context.save();
    context.globalAlpha = mediaOpacity;
    const photoBackdrop = scene.media?.kind !== 'video' ? scene.media?.backdrop : undefined;
    const zoom = effect === 'zoom' && scene.media?.kind === 'image'
      ? 0.025 + 0.095 * smoothstep(time / sceneDuration)
      : 0;
    drawFramedMedia(context, media, photoBackdrop, zoom);

    if (effect === 'light-leak' && time < LIGHT_LEAK_DURATION) {
      drawLightLeak(context, time, sceneIndex);
    }

    applyPhotoLook(context, look);
    drawMediaScrim(context);
    context.restore();
  }
  if (mosaicFrame) drawMosaic(context, mosaicFrame, look);

  context.textBaseline = 'top';
  context.textAlign = 'left';
  if (opening) {
    drawHighlightOpening(context, look, time, edge, sceneCount, openingPhotos);
  } else if (highlight && !mosaicFrame && sceneIndex > 0 && time < HIGHLIGHT_CUT_DURATION) {
    drawHighlightCut(context, style.accent, time, edge);
  }

  context.fillStyle = style.accent;
  context.font = '600 26px system-ui, sans-serif';
  context.fillText('MY YEAR', edge, 72);
  context.save();
  if (opening) context.globalAlpha = Math.max(0, 1 - (HIGHLIGHT_OPEN_DURATION - time) / 0.38);
  context.textAlign = 'right';
  context.fillText('2026', WIDTH - edge, 72);
  context.restore();

  const heading = scene.prompt.trim() || DEFAULT_MEMORY_HEADING;
  const caption = scene.caption.trim();
  const hasCaption = Boolean(caption && caption !== heading);
  const featureText = hasCaption ? caption : heading;
  const availableHeight = 300;
  let fontSize = media ? 62 : 72;
  context.font = `${fontSize}px Georgia, 'Times New Roman', serif`;
  let lines = wrapLines(context, featureText, contentWidth);

  while (lines.length * fontSize * 1.09 > availableHeight && fontSize > 23) {
    fontSize -= 2;
    context.font = `${fontSize}px Georgia, 'Times New Roman', serif`;
    lines = wrapLines(context, featureText, contentWidth);
  }

  const lineHeight = fontSize * 1.09;
  const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`;
  }

  const textTop = HEIGHT - 142 - lines.length * lineHeight;
  if (hasCaption) {
    context.save();
    context.fillStyle = style.accent;
    context.font = '600 30px system-ui, sans-serif';
    context.shadowColor = '#110d1b';
    context.shadowBlur = 8;
    const headingLines = wrapLines(context, heading, contentWidth);
    const headingTop = textTop - 15 - headingLines.length * 37;
    headingLines.forEach((line, index) => context.fillText(line, edge, headingTop + index * 37));
    context.restore();
  }

  context.save();
  context.globalAlpha = hasCaption && !highlight ? opacity : 1;
  context.fillStyle = style.foreground;
  context.font = `${fontSize}px Georgia, 'Times New Roman', serif`;
  lines.forEach((line, index) => context.fillText(line, edge, textTop + index * lineHeight));
  context.restore();
}

export async function prepareRecap(scenes: readonly Scene[], signal?: AbortSignal): Promise<PreparedRecap> {
  if (!scenes.length) throw new Error('Add a moment to your recap first.');
  const preparedScenes: PreparedScene[] = [];

  function dispose() {
    for (const scene of preparedScenes) {
      if (scene.media?.kind === 'video') scene.media.dispose();
    }
  }

  try {
    for (const { media, ...scene } of scenes) {
      signal?.throwIfAborted();
      let prepared: PreparedScene['media'];
      if (media?.kind === 'video') prepared = await prepareClip(media.src, signal);
      else if (media) prepared = await prepareImage(media, signal);
      preparedScenes.push({ ...scene, media: prepared });
    }
    signal?.throwIfAborted();
  } catch (error) {
    dispose();
    throw error;
  }

  let totalFrames = 0;
  const stillTimelineFrames = Math.max(DURATION, preparedScenes.length * MIN_MEMORY_DURATION) * FRAME_RATE;
  const timeline = preparedScenes.map((scene, index) => {
    const nominalEnd = Math.round((index + 1) * stillTimelineFrames / preparedScenes.length);
    const nominalStart = Math.round(index * stillTimelineFrames / preparedScenes.length);
    const clipFrames = scene.media?.kind === 'video' ? Math.round(scene.media.duration * FRAME_RATE) : 0;
    const startFrame = totalFrames;
    totalFrames += Math.max(nominalEnd - nominalStart, clipFrames);
    return { scene, startFrame, endFrame: totalFrames };
  });
  const duration = totalFrames / FRAME_RATE;
  const photos: TimedPhoto[] = timeline.flatMap(({ scene, startFrame, endFrame }) =>
    scene.media && scene.media.kind !== 'video'
      ? [{ photo: scene.media, start: startFrame / FRAME_RATE, end: endFrame / FRAME_RATE }]
      : []);
  const openingPhotos = photos.slice(0, 3).map(({ photo }) => photo.canvas);
  const mosaic = prepareMosaic(photos, duration / 2);
  const renders = new WeakMap<HTMLCanvasElement, { tail: Promise<void>; request: symbol }>();
  const playingClips = new WeakMap<HTMLCanvasElement, PreparedClip>();
  const stillFrames = new WeakMap<HTMLCanvasElement, { sceneIndex: number; look: Look; effect: MotionEffect }>();

  return {
    duration,
    render(canvas, timeSeconds, look, mode = 'export', effect = 'fade') {
      if (mode !== 'playback') {
        playingClips.get(canvas)?.pause(canvas);
        playingClips.delete(canvas);
      }
      const previous = renders.get(canvas)?.tail ?? Promise.resolve();
      const request = Symbol();
      const isCurrent = () => renders.get(canvas)?.request === request;
      const next = previous.catch(() => undefined).then(async () => {
        signal?.throwIfAborted();
        if (!isCurrent()) return;
        const time = Math.max(0, Math.min(timeSeconds, duration));
        const index = timeline.findIndex(({ endFrame }) => time < endFrame / FRAME_RATE);
        const sceneIndex = index === -1 ? timeline.length - 1 : index;
        const { scene, startFrame, endFrame } = timeline[sceneIndex];
        const localTime = time - startFrame / FRAME_RATE;
        const sceneDuration = (endFrame - startFrame) / FRAME_RATE;
        const clip = scene.media?.kind === 'video' ? scene.media : undefined;
        const nextPlayingClip = mode === 'playback' ? clip : undefined;
        const previousClip = playingClips.get(canvas);
        if (previousClip !== nextPlayingClip) {
          previousClip?.pause(canvas);
          if (nextPlayingClip) playingClips.set(canvas, nextPlayingClip);
          else playingClips.delete(canvas);
        }

        const scale = mode === 'export' ? 1 : PREVIEW_SCALE;
        const width = WIDTH * scale;
        const height = HEIGHT * scale;
        const movingPhoto = effect === 'zoom' && scene.media?.kind === 'image';
        const activeLeak = effect === 'light-leak' && !!scene.media && localTime < LIGHT_LEAK_DURATION;
        const activeHighlight = effect === 'highlight-reel' &&
          localTime < (sceneIndex === 0 ? HIGHLIGHT_OPEN_DURATION : HIGHLIGHT_CUT_DURATION);
        const mosaicTime = mosaic && time - mosaic.zoomStart;
        const mosaicFrame = effect === 'highlight-reel' && mosaic && mosaicTime !== undefined &&
          mosaicTime > -MOSAIC_ENTER_DURATION && mosaicTime < MOSAIC_ZOOM_DURATION
          ? { mosaic, time: mosaicTime }
          : undefined;
        // Mosaic motion can begin after a still frame of the same photo has been cached.
        const still = mode !== 'export' && !clip && !movingPhoto && !activeLeak && !activeHighlight && !mosaicFrame &&
          (sceneIndex === 0 || localTime >= SCENE_FADE_IN) &&
          (sceneIndex === timeline.length - 1 || sceneDuration - localTime >= SCENE_FADE_OUT);
        const previousStill = stillFrames.get(canvas);
        if (still && previousStill?.sceneIndex === sceneIndex && previousStill.look === look &&
            previousStill.effect === effect && canvas.width === width && canvas.height === height) return;

        let media: ClipFrame | undefined;
        if (clip) {
          try {
            const frame = nextPlayingClip
              ? await clip.playFrameAt(canvas, localTime)
              : await clip.frameAt(canvas, localTime);
            if (frame === null) return; // The current preview canvas stays visible while video buffers.
            media = frame;
            if (!media) throw new Error('No video frame was decoded.');
          } catch (error) {
            signal?.throwIfAborted();
            if (!isCurrent()) return;
            throw new ClipReadError('This clip couldn’t be read. Try an H.264 MP4, WebM, or a photo.', { cause: error });
          }
        } else if (scene.media?.kind !== 'video') {
          media = scene.media?.canvas;
        }

        signal?.throwIfAborted();
        if (!isCurrent()) return;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        const context = getContext(canvas);
        context.setTransform(scale, 0, 0, scale, 0, 0);
        drawScene(context, scene, media, look, effect, localTime, sceneDuration, sceneIndex,
          timeline.length, openingPhotos, mosaicFrame);
        if (still) stillFrames.set(canvas, { sceneIndex, look, effect });
        else stillFrames.delete(canvas);
      });

      renders.set(canvas, { tail: next, request });
      return next;
    },
    release(canvas) {
      renders.delete(canvas);
      playingClips.delete(canvas);
      stillFrames.delete(canvas);
      for (const scene of preparedScenes) {
        if (scene.media?.kind === 'video') scene.media.release(canvas);
      }
    },
    dispose,
  };
}

export async function exportRecap(
  recap: PreparedRecap,
  look: Look,
  options: ExportOptions = {},
): Promise<Blob> {
  const { signal, onProgress, music, effect } = options;
  const lifecycle = createExportLifecycle(signal, options.onStage);
  let canvas = createExportCanvas();
  let addingMusic = false;
  const release = () => recap.release(canvas);
  signal?.addEventListener('abort', release, { once: true });

  try {
    await lifecycle.waitForForeground();
    const native = await canEncodeVideo('avc', { width: WIDTH, height: HEIGHT, bitrate: BITRATE });
    const videoOptions = { signal, effect, onProgress: music ? (fraction: number) => onProgress?.(fraction * 0.92) : onProgress };
    let video: ArrayBuffer | Uint8Array<ArrayBuffer>;
    try {
      video = native
        ? await encodeNative(recap, canvas, look, lifecycle, videoOptions)
        : await encodeSoftware(recap, canvas, look, lifecycle, videoOptions);
    } catch (error) {
      signal?.throwIfAborted();
      if (!native || error instanceof ClipReadError) throw error;

      release();
      canvas = createExportCanvas();
      lifecycle.setForegroundStage('recovering');
      onProgress?.(0);
      video = await encodeSoftware(recap, canvas, look, lifecycle, videoOptions);
    }

    let data = video;
    if (music) {
      // The video decoder and full-size canvas are no longer needed for muxing.
      release();
      canvas.width = 0;
      canvas.height = 0;
      addingMusic = true;
      await lifecycle.waitForForeground();
      const nativeAudio = !softwareAudioRegistered && await canEncodeAudio('aac', {
        bitrate: MUSIC_BITRATE,
        numberOfChannels: music.numberOfChannels,
        sampleRate: music.sampleRate,
      });
      if (!nativeAudio) await registerSoftwareAudio(lifecycle);
      const audioInterruptions = lifecycle.interruptions;
      try {
        data = await addMusicToVideo(video, music, recap.duration, lifecycle, options);
      } catch (error) {
        signal?.throwIfAborted();
        if (!nativeAudio && audioInterruptions === lifecycle.interruptions) throw error;

        lifecycle.setForegroundStage('recovering');
        await registerSoftwareAudio(lifecycle);
        data = await addMusicToVideo(video, music, recap.duration, lifecycle, options);
      }
    }

    await lifecycle.waitForForeground();
    if (!data.byteLength) throw new Error('The export did not produce a video.');
    onProgress?.(1);
    return new Blob([data], { type: 'video/mp4' });
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ClipReadError) throw error;
    console.error('Recap export failed.', error);
    throw new Error(addingMusic
      ? 'The music couldn’t be added to the MP4 in this browser. Try exporting again.'
      : 'The video couldn’t be encoded as an MP4. Try exporting again.', { cause: error });
  } finally {
    signal?.removeEventListener('abort', release);
    lifecycle.dispose();
    release();
  }
}

function createExportCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  return canvas;
}

let softwareAudioRegistered = false;

async function registerSoftwareAudio(lifecycle: ExportLifecycle) {
  await lifecycle.waitForForeground();
  if (softwareAudioRegistered) return;
  const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
  await lifecycle.waitForForeground();
  // Use the package's same-origin worker in browsers that restrict blob: workers.
  if (typeof Worker !== 'undefined') {
    Reflect.set(globalThis, Symbol.for('@mediabunny/aac-encoder:workerUrl'), aacEncoderWorkerUrl);
  }
  registerAacEncoder();
  softwareAudioRegistered = true;
}

type ExportOptions = {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  onStage?: (stage: ExportStage) => void;
  music?: AudioBuffer;
  effect?: MotionEffect;
};

async function addMusicToVideo(
  video: ArrayBuffer | Uint8Array<ArrayBuffer>,
  music: AudioBuffer,
  duration: number,
  lifecycle: ExportLifecycle,
  { onProgress }: ExportOptions,
) {
  const input = new Input({ formats: [MP4], source: new BufferSource(video) });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });

  try {
    await lifecycle.waitForForeground();
    const track = await input.getPrimaryVideoTrack();
    const decoderConfig = await track?.getDecoderConfig();
    if (!track || !decoderConfig) throw new Error('The generated video track couldn’t be read.');
    await lifecycle.waitForForeground();
    lifecycle.setForegroundStage('working');
    onProgress?.(0.92);

    // Copy H.264 packets so both video encoders can share the same AAC muxer.
    const pictures = new EncodedVideoPacketSource('avc');
    const soundtrack = new AudioSampleSource({ codec: 'aac', bitrate: MUSIC_BITRATE });
    output.addVideoTrack(pictures, { frameRate: FRAME_RATE });
    output.addAudioTrack(soundtrack);
    await output.start();

    let frame = 0;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await lifecycle.waitForForeground();
      await pictures.add(packet, frame === 0 ? { decoderConfig } : undefined);
      frame += 1;
      if (frame % 60 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    pictures.close();

    // AAC pads partial frames. Trim at most one frame to preserve the video duration.
    const { sampleRate, numberOfChannels } = music;
    const musicFrames = Math.min(music.length, Math.round(duration * sampleRate));
    const alignedFrames = musicFrames - musicFrames % AAC_FRAME_SAMPLES || musicFrames;
    const pcm = new Float32Array(AUDIO_CHUNK_FRAMES * numberOfChannels);
    for (let offset = 0; offset < alignedFrames; offset += AUDIO_CHUNK_FRAMES) {
      await lifecycle.waitForForeground();
      const frames = Math.min(AUDIO_CHUNK_FRAMES, alignedFrames - offset);
      for (let channel = 0; channel < numberOfChannels; channel++) {
        music.copyFromChannel(pcm.subarray(channel * frames, (channel + 1) * frames), channel, offset);
      }
      const sample = new AudioSample({
        format: 'f32-planar',
        data: pcm.subarray(0, frames * numberOfChannels),
        sampleRate,
        numberOfChannels,
        timestamp: offset / sampleRate,
      });
      try {
        await soundtrack.add(sample);
      } finally {
        sample.close();
      }
      onProgress?.(0.94 + 0.05 * (offset + frames) / alignedFrames);
    }

    await lifecycle.waitForForeground();
    await output.finalize();
    if (!target.buffer) throw new Error('The music muxer returned no video.');
    return target.buffer;
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    input.dispose();
  }
}

async function encodeFrames(
  recap: PreparedRecap,
  canvas: HTMLCanvasElement,
  look: Look,
  lifecycle: ExportLifecycle,
  { signal, onProgress, effect }: ExportOptions,
  encodeFrame: (time: number) => void | Promise<void>,
) {
  const frameCount = Math.round(recap.duration * FRAME_RATE);

  for (let frame = 0; frame < frameCount; frame += 1) {
    await lifecycle.waitForForeground();
    const time = frame / FRAME_RATE;
    const interruptions = lifecycle.interruptions;
    try {
      await recap.render(canvas, time, look, 'export', effect);
    } catch (error) {
      signal?.throwIfAborted();
      if (interruptions === lifecycle.interruptions) throw error;

      // Reopen a decoder whose pending seek was interrupted while hidden, keeping encoded frames.
      recap.release(canvas);
      lifecycle.setForegroundStage('recovering');
      await lifecycle.waitForForeground();
      await recap.render(canvas, time, look, 'export', effect);
    }
    await lifecycle.waitForForeground();
    await encodeFrame(time);

    if (frame % 6 === 0) {
      lifecycle.setForegroundStage('working');
      onProgress?.(frame / (frameCount + 1));
      // Yield to let the browser paint progress and respond to cancellation.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  await lifecycle.waitForForeground();
}

async function encodeNative(
  recap: PreparedRecap,
  canvas: HTMLCanvasElement,
  look: Look,
  lifecycle: ExportLifecycle,
  options: ExportOptions,
) {
  const target = new BufferTarget();
  const format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  const output = new Output({ format, target });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: BITRATE });
  output.addVideoTrack(source, { frameRate: FRAME_RATE });

  try {
    await lifecycle.waitForForeground();
    await output.start();
    await encodeFrames(recap, canvas, look, lifecycle, options, (time) => source.add(time, 1 / FRAME_RATE));
    await output.finalize();
    if (!target.buffer) throw new Error('The native encoder returned no video.');
    return target.buffer;
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  }
}

type SoftwareEncoder = Pick<typeof import('h264-mp4-encoder'), 'createH264MP4Encoder'>;
let softwareRuntime: Promise<SoftwareEncoder> | undefined;
let exportNumber = 0;

function loadSoftwareEncoder() {
  if (softwareRuntime) return softwareRuntime;

  // Load the package’s browser build only on devices without native H.264 encoding.
  const script = document.createElement('script');
  script.src = softwareEncoderUrl;
  softwareRuntime = new Promise<SoftwareEncoder>((resolve, reject) => {
    function fail() {
      softwareRuntime = undefined;
      script.remove();
      reject(new Error('The backup MP4 encoder couldn’t be loaded.'));
    }

    script.onload = () => {
      const encoder = (window as Window & { HME?: SoftwareEncoder }).HME;
      if (encoder?.createH264MP4Encoder) resolve(encoder);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });

  return softwareRuntime;
}

async function encodeSoftware(
  recap: PreparedRecap,
  canvas: HTMLCanvasElement,
  look: Look,
  lifecycle: ExportLifecycle,
  options: ExportOptions,
) {
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) throw new Error('This browser couldn’t read the canvas.');

  await lifecycle.waitForForeground();
  const runtime = await loadSoftwareEncoder();
  await lifecycle.waitForForeground();
  const encoder = await runtime.createH264MP4Encoder();
  const outputFilename = `recap-${++exportNumber}.mp4`;
  encoder.outputFilename = outputFilename;
  encoder.width = WIDTH;
  encoder.height = HEIGHT;
  encoder.frameRate = FRAME_RATE;
  encoder.kbps = BITRATE / 1000;
  encoder.speed = 9;
  encoder.groupOfPictures = FRAME_RATE * 2;
  let initialized = false;

  try {
    await lifecycle.waitForForeground();
    encoder.initialize();
    initialized = true;
    try {
      await encodeFrames(recap, canvas, look, lifecycle, options, () => {
        encoder.addFrameRgba(context.getImageData(0, 0, WIDTH, HEIGHT).data);
      });
    } finally {
      encoder.finalize();
    }
    return new Uint8Array(encoder.FS.readFile(outputFilename, { encoding: 'binary' }));
  } finally {
    try {
      if (initialized) encoder.FS.unlink(outputFilename);
    } catch {
      // A cancelled encoder may never have created the virtual output file.
    } finally {
      encoder.delete();
    }
  }
}
