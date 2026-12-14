'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';

interface SpeechInput {
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechBrowser = Window & {
  SpeechRecognition?: new () => SpeechInput;
  webkitSpeechRecognition?: new () => SpeechInput;
};

export function ComposerInputs({
  disabled,
  onInsert,
}: {
  disabled: boolean;
  onInsert: (text: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const recognition = useRef<SpeechInput | null>(null);
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const browser = window as SpeechBrowser;
    setSpeechAvailable(Boolean(browser.SpeechRecognition ?? browser.webkitSpeechRecognition));
    return () => recognition.current?.abort();
  }, []);

  function startDictation() {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const browser = window as SpeechBrowser;
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognition) return;
    const input = new Recognition();
    recognition.current = input;
    input.onresult = (event) => {
      const transcript = Array.from(event.results, (result) => result[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (transcript) onInsert(transcript);
    };
    input.onerror = () =>
      setError('Dictation is unavailable. Check microphone access and try again.');
    input.onend = () => {
      setListening(false);
      recognition.current = null;
    };
    setError('');
    try {
      input.start();
      setListening(true);
    } catch {
      input.onerror();
    }
  }

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap gap-1">
        <input
          ref={fileInput}
          type="file"
          aria-label="Text attachment"
          accept=".txt,.md,text/plain,text/markdown"
          hidden
          onChange={async (event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            input.value = '';
            if (!file) return;
            if (!/\.(txt|md)$/i.test(file.name) || file.size > 16_384) {
              setError('Choose a text or Markdown file up to 16 KB.');
              return;
            }
            try {
              const text = await file.text();
              if (!text.trim() || text.includes('\0')) {
                setError('Choose a nonempty text or Markdown file.');
                return;
              }
              setError('');
              onInsert(`\n\nAttachment: ${file.name}\n${text}`);
            } catch {
              setError('Could not read the attachment.');
            }
          }}
        />
        <Button
          label="Attach text"
          variant="ghost"
          size="sm"
          type="button"
          isDisabled={disabled}
          onClick={() => fileInput.current?.click()}
        />
        {speechAvailable && (
          <Button
            label={listening ? 'Stop dictation' : 'Dictate'}
            variant="ghost"
            size="sm"
            type="button"
            isDisabled={disabled && !listening}
            onClick={startDictation}
          />
        )}
      </div>
      {listening && <Text type="supporting">Listening…</Text>}
      {error && (
        <p role="status" className="px-2 pb-2 text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
