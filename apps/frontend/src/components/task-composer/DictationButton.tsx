import type { JSX } from "react";
import { Mic } from "lucide-react";
import { getSpeechRecognitionClass, type useDictation } from "../../hooks/useDictation";
import { Tooltip } from "../Tooltip";

export function DictationButton({ cloudVoice, listening, toggleListening }: Pick<ReturnType<typeof useDictation>, "cloudVoice" | "listening" | "toggleListening">): JSX.Element | null {
  return typeof MediaRecorder !== "undefined" ? (
    <Tooltip content="Dictate — transcribed with Workers AI Whisper" side="top">
      <button
        type="button"
        onClick={cloudVoice.toggle}
        aria-label={cloudVoice.recording ? "Stop voice input" : "Voice input"}
        aria-pressed={cloudVoice.recording}
        disabled={cloudVoice.busy}
        className={`inline-flex items-center justify-center size-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) rounded-button border transition-colors cursor-pointer ${
          cloudVoice.recording
            ? "bg-(--primary) text-(--primary-text) border-(--accent-border)"
            : "text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) border-(--border-1)"
        }`}
      >
        <Mic aria-hidden="true" className="size-4" />
      </button>
    </Tooltip>
  ) : getSpeechRecognitionClass() ? (
    <Tooltip content="Dictate — uses your browser's speech recognition" side="top">
      <button
        type="button"
        onClick={toggleListening}
        aria-label={listening ? "Stop voice input" : "Voice input"}
        aria-pressed={listening}
        className={`inline-flex items-center justify-center size-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) rounded-button border transition-colors cursor-pointer ${
          listening
            ? "bg-(--primary) text-(--primary-text) border-(--accent-border)"
            : "text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) border-(--border-1)"
        }`}
      >
        <Mic aria-hidden="true" className="size-4" />
      </button>
    </Tooltip>
  ) : null;
}
