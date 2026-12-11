export type MicPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

const MIC_STORAGE_KEY = 'bhashabook_mic_permission_v1';

let persistentStream: MediaStream | null = null;
let inFlightAcquire: Promise<MediaStream> | null = null;

export function isMobileSpeechDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function isMicrophoneBlockedByFramePolicy(): boolean {
  if (typeof document === 'undefined') return false;
  const docAny = document as unknown as {
    permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
    featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  };
  return (
    docAny.permissionsPolicy?.allowsFeature?.('microphone') === false ||
    docAny.featurePolicy?.allowsFeature?.('microphone') === false
  );
}

export function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getSavedMicPermissionHint(): MicPermissionState | null {
  try {
    const val = window.localStorage.getItem(MIC_STORAGE_KEY);
    if (val === 'granted' || val === 'prompt' || val === 'denied') return val;
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveMicPermissionHint(state: MicPermissionState): void {
  try {
    if (state === 'unsupported') return;
    window.localStorage.setItem(MIC_STORAGE_KEY, state);
  } catch {
    // ignore storage errors
  }
}

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return 'unsupported';
  }

  if (isMicrophoneBlockedByFramePolicy()) {
    return 'denied';
  }

  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      const state = status.state as MicPermissionState;
      saveMicPermissionHint(state);
      return state;
    }
  } catch {
    // Safari / some browsers throw on permissions.query({ name: 'microphone' })
  }

  if (persistentStream && persistentStream.getAudioTracks().some((t) => t.readyState === 'live')) {
    return 'granted';
  }

  return getSavedMicPermissionHint() || 'prompt';
}

export function subscribeMicrophonePermission(
  onChange: (state: MicPermissionState) => void
): () => void {
  let cancelled = false;
  let permStatus: PermissionStatus | null = null;

  const handleStatusChange = () => {
    if (cancelled || !permStatus) return;
    const next = permStatus.state as MicPermissionState;
    saveMicPermissionHint(next);
    if (next === 'denied') {
      releaseMicrophoneStream();
    }
    onChange(next);
  };

  (async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.permissions?.query ||
      isMicrophoneBlockedByFramePolicy()
    ) {
      const fallback = await queryMicrophonePermission();
      if (!cancelled) onChange(fallback);
      return;
    }

    try {
      permStatus = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      if (cancelled) return;
      const state = permStatus.state as MicPermissionState;
      saveMicPermissionHint(state);
      onChange(state);
      permStatus.addEventListener('change', handleStatusChange);
    } catch {
      const fallback = await queryMicrophonePermission();
      if (!cancelled) onChange(fallback);
    }
  })();

  return () => {
    cancelled = true;
    if (permStatus) {
      permStatus.removeEventListener('change', handleStatusChange);
    }
  };
}

function hasLiveAudioTrack(stream: MediaStream | null): stream is MediaStream {
  return Boolean(
    stream &&
      stream.active &&
      stream.getAudioTracks().some((track) => track.readyState === 'live')
  );
}

/**
 * Requests or reuses a persistent microphone MediaStream tuned for voice capture.
 * Keeps audio tracks alive across captures in the active session to prevent repeated permission prompts.
 */
export async function acquireMicrophoneStream(): Promise<MediaStream> {
  if (hasLiveAudioTrack(persistentStream)) {
    persistentStream.getAudioTracks().forEach((track) => {
      track.enabled = true;
    });
    saveMicPermissionHint('granted');
    return persistentStream;
  }

  if (inFlightAcquire) {
    return inFlightAcquire;
  }

  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    throw new DOMException('Microphone capture is unsupported in this browser context.', 'NotSupportedError');
  }

  inFlightAcquire = (async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (firstErr) {
      const errName =
        firstErr instanceof DOMException || firstErr instanceof Error ? firstErr.name : '';
      if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } else {
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          saveMicPermissionHint('denied');
        }
        throw firstErr;
      }
    }

    stream.getAudioTracks().forEach((track) => {
      track.enabled = true;
      track.addEventListener('ended', () => {
        if (persistentStream === stream && !hasLiveAudioTrack(stream)) {
          persistentStream = null;
        }
      });
    });

    persistentStream = stream;
    saveMicPermissionHint('granted');
    return stream;
  })();

  try {
    return await inFlightAcquire;
  } finally {
    inFlightAcquire = null;
  }
}

/**
 * Pre-warms the persistent microphone stream only when permission is already granted,
 * avoiding unexpected permission popups outside explicit user gestures.
 */
export async function warmUpMicrophoneIfGranted(): Promise<boolean> {
  const state = await queryMicrophonePermission();
  if (state !== 'granted') return false;
  try {
    const stream = await acquireMicrophoneStream();
    // Pause audio input transmission while idle in modal until user clicks Voice
    stream.getAudioTracks().forEach((t) => {
      t.enabled = false;
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Mutes the persistent microphone track when idle without tearing down permission.
 */
export function pauseMicrophoneStream(): void {
  if (!persistentStream) return;
  persistentStream.getAudioTracks().forEach((track) => {
    track.enabled = false;
  });
}

/**
 * Releases active microphone hardware tracks when closing the voice capture session.
 */
export function releaseMicrophoneStream(): void {
  if (!persistentStream) return;
  try {
    persistentStream.getTracks().forEach((track) => track.stop());
  } catch {
    // ignore cleanup error
  }
  persistentStream = null;
}

export function describeMicrophoneAccessError(err: unknown): {
  message: string;
  isPermissionIssue: boolean;
  canOpenTopTab: boolean;
} {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  const inIframe = isInsideIframe();

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return {
      message: 'Microphone requires HTTPS or localhost. Type/paste text below or upload an audio clip.',
      isPermissionIssue: false,
      canOpenTopTab: false,
    };
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    const blockedByFrame = isMicrophoneBlockedByFramePolicy();
    return {
      message: blockedByFrame
        ? 'Microphone is blocked by browser frame security policy. Open in a full browser tab or upload an audio clip below.'
        : 'Microphone permission denied. Allow Microphone in your browser address bar, then tap Retry Mic — or open in a full tab.',
      isPermissionIssue: true,
      canOpenTopTab: inIframe,
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      message: 'No microphone device detected. Connect a mic, upload an audio file, or type/paste text below.',
      isPermissionIssue: false,
      canOpenTopTab: false,
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      message: 'Microphone is busy in another app or tab. Close other audio apps and tap Retry Mic.',
      isPermissionIssue: false,
      canOpenTopTab: false,
    };
  }

  return {
    message: 'Could not initialize microphone capture. Tap Retry Mic, upload an audio clip, or type/paste text below.',
    isPermissionIssue: true,
    canOpenTopTab: inIframe,
  };
}
