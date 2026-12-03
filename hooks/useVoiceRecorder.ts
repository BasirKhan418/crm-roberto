'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { VOICE_MAX_DURATION_SEC } from '@/lib/chat/constants';
import { baseMimeType, pickRecorderMimeType, voiceDurationSec } from '@/lib/chat/ui-format';

export type VoiceRecording = { blob: Blob; mimeType: string; durationSec: number };
export type VoiceRecorderState = 'idle' | 'requesting' | 'recording';
export type VoiceRecorderError = 'permission' | 'unsupported' | 'failed';

/** True when this browser can record audio (MediaRecorder + getUserMedia + webm or mp4). Call in effects / handlers only. */
export function browserCanRecord(): boolean {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return false;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return false;
  return pickRecorderMimeType((type) => window.MediaRecorder.isTypeSupported(type)) !== null;
}

/**
 * M06/F4: voice-note recorder (MediaRecorder: audio/webm on Chrome, audio/mp4 on Safari). At most 5 minutes (stops
 * itself), visible elapsed time, cancel discards the recording. `onComplete` receives the blob and its duration.
 */
export function useVoiceRecorder(params: { onComplete: (recording: VoiceRecording) => void; onError: (error: VoiceRecorderError) => void }) {
  const [state, setState] = useState<VoiceRecorderState>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const discardRef = useRef(false);
  const callbacksRef = useRef(params);

  useEffect(() => {
    callbacksRef.current = params;
  });

  const release = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, []);

  useEffect(
    () => () => {
      discardRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      release();
    },
    [release]
  );

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }, []);

  const cancel = useCallback(() => {
    discardRef.current = true;
    stop();
  }, [stop]);

  const start = useCallback(async () => {
    if (recorderRef.current) return;
    if (!browserCanRecord()) {
      callbacksRef.current.onError('unsupported');
      return;
    }
    setState('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setState('idle');
      callbacksRef.current.onError('permission');
      return;
    }
    const mimeType = pickRecorderMimeType((type) => window.MediaRecorder.isTypeSupported(type)) ?? 'audio/webm';
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType });
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setState('idle');
      callbacksRef.current.onError('failed');
      return;
    }
    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];
    discardRef.current = false;
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const durationSec = voiceDurationSec(Date.now() - startedAtRef.current);
      const type = baseMimeType(recorder.mimeType) || mimeType;
      const blob = new Blob(chunksRef.current, { type });
      chunksRef.current = [];
      const discarded = discardRef.current;
      release();
      setState('idle');
      setElapsedSec(0);
      if (!discarded && blob.size > 0) callbacksRef.current.onComplete({ blob, mimeType: type, durationSec });
    };
    startedAtRef.current = Date.now();
    setElapsedSec(0);
    recorder.start(1000);
    setState('recording');
    timerRef.current = window.setInterval(() => {
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      setElapsedSec(Math.min(VOICE_MAX_DURATION_SEC, seconds));
      if (seconds >= VOICE_MAX_DURATION_SEC) stop();
    }, 250);
  }, [release, stop]);

  return { state, elapsedSec, start, stop, cancel };
}
