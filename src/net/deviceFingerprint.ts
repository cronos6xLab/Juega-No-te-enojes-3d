import type { DeviceHardwareSignals } from './billing';

const TRIAL_LOCAL_KEY = 'nte3d_free_round_used_v1';
const TRIAL_COOKIE_NAME = 'nte3d_fr_v1';
const IDB_NAME = 'nte3d_device_guard';
const IDB_STORE = 'flags';

function getWebglInfo(): { vendor: string; renderer: string } {
  if (typeof document === 'undefined') return { vendor: '', renderer: '' };
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (!gl) return { vendor: '', renderer: '' };
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      const vendor = String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? '');
      const renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '');
      return { vendor: vendor.slice(0, 80), renderer: renderer.slice(0, 140) };
    }
    return {
      vendor: String(gl.getParameter(gl.VENDOR) ?? '').slice(0, 80),
      renderer: String(gl.getParameter(gl.RENDERER) ?? '').slice(0, 140),
    };
  } catch {
    return { vendor: '', renderer: '' };
  }
}

function getCanvasSignature(): string {
  if (typeof document === 'undefined') return '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 44;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.textBaseline = 'top';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#d92d20';
    ctx.fillRect(6, 4, 48, 22);
    ctx.fillStyle = '#1c1917';
    ctx.fillText('NoTeEnojes3D-v1', 10, 10);
    ctx.strokeStyle = '#2563eb';
    ctx.beginPath();
    ctx.arc(165, 22, 14, 0, Math.PI * 1.65);
    ctx.stroke();
    const raw = canvas.toDataURL('image/png');
    // Compact FNV-1a 32-bit digest so payload stays tiny
    let h = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  } catch {
    return '';
  }
}

function getAudioHardwareInfo(): { sampleRate: number; channels: number } {
  if (typeof window === 'undefined') return { sampleRate: 0, channels: 0 };
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return { sampleRate: 0, channels: 0 };
    const ctx = new Ctor();
    const sampleRate = Number(ctx.sampleRate) || 0;
    const channels = Number(ctx.destination?.maxChannelCount) || 0;
    void ctx.close().catch(() => {});
    return { sampleRate, channels };
  } catch {
    return { sampleRate: 0, channels: 0 };
  }
}

export function collectDeviceHardwareSignals(): DeviceHardwareSignals {
  if (typeof window === 'undefined') {
    return {
      screenWidth: 0,
      screenHeight: 0,
      colorDepth: 0,
      pixelRatio: 1,
      hardwareConcurrency: 0,
      deviceMemory: 0,
      maxTouchPoints: 0,
      platform: '',
      timezone: '',
      timezoneOffset: 0,
      language: '',
      webglVendor: '',
      webglRenderer: '',
      audioSampleRate: 0,
      audioChannels: 0,
      canvasSignature: '',
    };
  }

  const webgl = getWebglInfo();
  const audio = getAudioHardwareInfo();
  let timezone = '';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    timezone = '';
  }

  return {
    screenWidth: Number(window.screen?.width) || 0,
    screenHeight: Number(window.screen?.height) || 0,
    colorDepth: Number(window.screen?.colorDepth) || 0,
    pixelRatio: Number(window.devicePixelRatio) || 1,
    hardwareConcurrency: Number(navigator.hardwareConcurrency) || 0,
    deviceMemory:
      Number((navigator as unknown as { deviceMemory?: number }).deviceMemory) || 0,
    maxTouchPoints: Number(navigator.maxTouchPoints) || 0,
    platform: String(navigator.platform ?? '').slice(0, 48),
    timezone: timezone.slice(0, 64),
    timezoneOffset: new Date().getTimezoneOffset(),
    language: String(navigator.language ?? '').slice(0, 24),
    webglVendor: webgl.vendor,
    webglRenderer: webgl.renderer,
    audioSampleRate: audio.sampleRate,
    audioChannels: audio.channels,
    canvasSignature: getCanvasSignature(),
  };
}

function readIdbTrialFlag(): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readonly');
          const getReq = tx.objectStore(IDB_STORE).get(TRIAL_LOCAL_KEY);
          getReq.onsuccess = () => {
            db.close();
            resolve(Boolean(getReq.result));
          };
          getReq.onerror = () => {
            db.close();
            resolve(false);
          };
        } catch {
          resolve(false);
        }
      };
    } catch {
      resolve(false);
    }
  });
}

function writeIdbTrialFlag(value: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => resolve();
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(value, TRIAL_LOCAL_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          resolve();
        }
      };
    } catch {
      resolve();
    }
  });
}

export async function hasLocalTrialMarker(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(TRIAL_LOCAL_KEY)) return true;
  } catch {
    // ignore
  }
  try {
    if (document.cookie.includes(`${TRIAL_COOKIE_NAME}=1`)) return true;
  } catch {
    // ignore
  }
  return await readIdbTrialFlag();
}

export async function persistLocalTrialMarker(roomCode: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const stamp = `${roomCode}:${Date.now()}`;
  try {
    window.localStorage.setItem(TRIAL_LOCAL_KEY, stamp);
  } catch {
    // ignore
  }
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure; SameSite=None' : '; SameSite=Lax';
    document.cookie = `${TRIAL_COOKIE_NAME}=1; Max-Age=31536000; Path=/${secure}`;
  } catch {
    // ignore
  }
  await writeIdbTrialFlag(stamp);
}
