import { useCallback, useEffect, useRef, useState } from "react";
import { useVoiceInput } from "./useVoiceInput";

// Ambient types for browser Web Speech API.
interface SpeechRecognitionResultItem {
  readonly transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultItem;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

export function getSpeechRecognitionClass(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as WindowWithSpeech;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function useDictation({ task, onTaskChange, isSubmitting }: {
  task: string;
  onTaskChange: (value: string) => void;
  isSubmitting: boolean;
}) {
  // T87 — voice dictation via Web Speech API (fallback when MediaRecorder is unavailable).
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const taskRef = useRef(task);
  taskRef.current = task;
  const onTaskChangeRef = useRef(onTaskChange);
  onTaskChangeRef.current = onTaskChange;

  const cloudVoice = useVoiceInput({
    onTranscript: (text) => {
      const currentTask = taskRef.current;
      onTaskChangeRef.current(currentTask.trimEnd() ? `${currentTask.trimEnd()} ${text}` : text);
    },
  });

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Recognition already stopped
      }
      recognitionRef.current = null;
    }
    setListening(false);
  }, []);

  const toggleListening = useCallback(() => {
    if (listening) {
      stopListening();
      return;
    }
    const SpeechClass = getSpeechRecognitionClass();
    if (!SpeechClass) return;

    try {
      const recognition = new SpeechClass();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang =
        typeof navigator !== "undefined" && navigator.language
          ? navigator.language
          : "en-US";

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result && (result.isFinal === undefined || result.isFinal)) {
            const item = result[0];
            if (item?.transcript) {
              transcript += item.transcript;
            }
          }
        }
        const text = transcript.trim();
        if (!text) return;
        const currentTask = taskRef.current;
        const nextTask = currentTask.trimEnd() ? `${currentTask.trimEnd()} ${text}` : text;
        onTaskChangeRef.current(nextTask);
      };

      recognition.onerror = () => {
        stopListening();
      };

      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      stopListening();
    }
  }, [listening, stopListening]);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  useEffect(() => {
    if (isSubmitting) {
      stopListening();
    }
  }, [isSubmitting, stopListening]);

  return { cloudVoice, listening, stopListening, toggleListening };
}
