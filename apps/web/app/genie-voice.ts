import { useCallback, useEffect, useRef, useState } from 'react';

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type VoiceWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const recognitionErrors: Record<string, string> = {
  'not-allowed': 'Allow microphone access in your browser to dictate a message.',
  'service-not-allowed': 'Speech recognition is unavailable in this browser. You can still type.',
  'audio-capture': 'The browser could not access a microphone. You can still type.',
  'no-speech': 'No speech was detected. Try the mic again or type your message.',
  network: 'Speech recognition could not connect. Try again or type your message.',
};

function recognitionConstructor() {
  const browser = window as VoiceWindow;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function useGenieVoice(active: boolean, onTranscript: (transcript: string) => void) {
  const capture = useRef<Recognition | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const readReplies = useRef(false);
  const visible = useRef(active);
  const [capabilities, setCapabilities] = useState<{ mic: boolean; speech: boolean }>();
  const [micState, setMicState] = useState<'idle' | 'listening' | 'stopping'>('idle');
  const [speaksReplies, setSpeaksReplies] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setCapabilities({
      mic: Boolean(recognitionConstructor()),
      speech: 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function',
    });
  }, []);

  const abortCapture = useCallback(() => {
    const recognition = capture.current;
    capture.current = null;
    recognition?.abort();
  }, []);

  const stopPlayback = useCallback(() => {
    if (!utterance.current) return;
    utterance.current = null;
    window.speechSynthesis.cancel();
  }, []);

  useEffect(() => {
    visible.current = active;
    if (!active) {
      setMicState('idle');
      setNotice('');
    }
    return () => {
      visible.current = false;
      abortCapture();
      stopPlayback();
    };
  }, [active, abortCapture, stopPlayback]);

  function toggleMic() {
    const current = capture.current;
    if (current) {
      if (micState === 'stopping') return;
      setMicState('stopping');
      try {
        current.stop();
      } catch {
        abortCapture();
        setMicState('idle');
        setNotice('Dictation was interrupted. Try the mic again or type your message.');
      }
      return;
    }
    const Recognizer = recognitionConstructor();
    if (!Recognizer || !active) return;
    stopPlayback();
    setNotice('');
    try {
      const recognition = new Recognizer();
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = false;
      let transcript = '';
      recognition.onresult = ({ results }) => {
        if (capture.current !== recognition) return;
        transcript = Array.from(results).filter((result) => result.isFinal)
          .map((result) => result[0].transcript.trim()).filter(Boolean).join(' ');
      };
      recognition.onerror = ({ error }) => {
        if (capture.current !== recognition) return;
        capture.current = null;
        setMicState('idle');
        setNotice(recognitionErrors[error] ?? 'Speech recognition stopped. Try the mic again or type your message.');
      };
      recognition.onend = () => {
        if (capture.current !== recognition) return;
        capture.current = null;
        setMicState('idle');
        if (transcript) onTranscript(transcript);
        setNotice(transcript ? 'Transcript ready. Review it before sending.' : recognitionErrors['no-speech']);
      };
      capture.current = recognition;
      setMicState('listening');
      recognition.start();
    } catch {
      capture.current = null;
      setMicState('idle');
      setNotice('Could not start the microphone. You can still type.');
    }
  }

  function toggleReplies() {
    if (!capabilities?.speech) return;
    readReplies.current = !readReplies.current;
    setSpeaksReplies(readReplies.current);
    if (!readReplies.current) stopPlayback();
  }

  function beforeSend() {
    abortCapture();
    stopPlayback();
    setMicState('idle');
    setNotice('');
  }

  function speak(text: string) {
    if (!readReplies.current || !visible.current || capture.current || !text.trim()) return;
    stopPlayback();
    try {
      const reply = new SpeechSynthesisUtterance(text.replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, '$1 rupees'));
      reply.lang = 'en-IN';
      reply.onend = () => {
        if (utterance.current === reply) utterance.current = null;
      };
      reply.onerror = () => {
        if (utterance.current !== reply) return;
        utterance.current = null;
        setNotice('Could not play this reply. You can read it in the chat.');
      };
      utterance.current = reply;
      window.speechSynthesis.speak(reply);
    } catch {
      utterance.current = null;
      setNotice('Could not play this reply. You can read it in the chat.');
    }
  }

  return { capabilities, micState, speaksReplies, notice, toggleMic, toggleReplies, beforeSend, speak };
}
