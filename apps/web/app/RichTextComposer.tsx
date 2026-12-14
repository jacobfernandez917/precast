'use client';

import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { useEffect, useMemo, useRef, type FormEvent } from 'react';
import { ComposerInputs } from './ComposerInputs';
import { composerDocumentToMarkdown } from './lib/composer-markdown';

interface RichTextComposerProps {
  placeholder: string;
  isSending: boolean;
  elapsedSeconds: number;
  extraInputs?: boolean;
  suggestion?: { text: string } | undefined;
  onSend: (message: string) => Promise<boolean>;
}

const EMPTY_EDITOR_STATE = {
  isEmpty: true,
  isBold: false,
  isItalic: false,
  isBulletList: false,
  isOrderedList: false,
};

/** Tiptap chat composer. It sends Markdown text, never editor HTML. */
export function RichTextComposer({
  placeholder,
  isSending,
  elapsedSeconds,
  onSend,
  suggestion,
  extraInputs,
}: RichTextComposerProps) {
  const editorRef = useRef<Editor | null>(null);
  const onSendRef = useRef(onSend);
  const isSendingRef = useRef(isSending);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    onSendRef.current = onSend;
    isSendingRef.current = isSending;
  }, [isSending, onSend]);

  async function submitCurrentEditor(): Promise<void> {
    const current = editorRef.current;
    if (!current || current.isDestroyed || current.isEmpty) return;
    if (isSubmittingRef.current || isSendingRef.current) return;

    const message = composerDocumentToMarkdown(current.getJSON());
    if (!message) return;

    isSubmittingRef.current = true;
    try {
      if (await onSendRef.current(message)) current.commands.clearContent(true);
    } finally {
      isSubmittingRef.current = false;
    }
  }

  const extensions = useMemo(
    () => [StarterKit, Placeholder.configure({ placeholder })],
    [placeholder],
  );

  const editor = useEditor({
    extensions,
    content: '',
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    onCreate: ({ editor: current }) => {
      editorRef.current = current;
    },
    onDestroy: () => {
      editorRef.current = null;
    },
    editorProps: {
      attributes: {
        'aria-label': 'Message',
        'aria-multiline': 'true',
        'aria-placeholder': placeholder,
        class: 'precast-composer-content',
        placeholder,
        role: 'textbox',
      },
      handleKeyDown: (_view, event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return false;
        event.preventDefault();
        void submitCurrentEditor();
        return true;
      },
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    if (editor && suggestion) {
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.insertText(suggestion.text);
          return true;
        })
        .run();
    }
  }, [editor, suggestion]);

  function insertText(text: string) {
    if (isSendingRef.current) return;
    editor
      ?.chain()
      .focus('end')
      .command(({ tr }) => {
        tr.insertText(text);
        return true;
      })
      .run();
  }

  const editorState =
    useEditorState({
      editor,
      selector: ({ editor: current }) =>
        current
          ? {
              isEmpty: current.isEmpty,
              isBold: current.isActive('bold'),
              isItalic: current.isActive('italic'),
              isBulletList: current.isActive('bulletList'),
              isOrderedList: current.isActive('orderedList'),
            }
          : EMPTY_EDITOR_STATE,
    }) ?? EMPTY_EDITOR_STATE;

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitCurrentEditor();
  }

  return (
    <form onSubmit={submitForm} aria-label="Message composer" className="flex flex-col gap-2">
      <div
        className={
          extraInputs
            ? 'precast-composer assistant-composer min-w-0 rounded-2xl border border-border bg-surface shadow-sm focus-within:border-[var(--color-border-emphasized)]'
            : 'precast-composer min-w-0 overflow-hidden rounded-xl border border-border bg-surface'
        }
      >
        <EditorContent editor={editor} />
        <div
          className={`flex flex-wrap items-start justify-between gap-2 p-2 ${extraInputs ? 'px-3 pb-3' : 'border-t border-border'}`}
        >
          {extraInputs ? (
            <ComposerInputs disabled={!editor || isSending} onInsert={insertText} />
          ) : (
            <div role="toolbar" aria-label="Message formatting" className="flex flex-wrap gap-1">
              <ToggleButton
                label="Bold"
                size="sm"
                isPressed={editorState.isBold}
                isDisabled={!editor || isSending}
                onPressedChange={() => editor?.chain().focus().toggleBold().run()}
              />
              <ToggleButton
                label="Italic"
                size="sm"
                isPressed={editorState.isItalic}
                isDisabled={!editor || isSending}
                onPressedChange={() => editor?.chain().focus().toggleItalic().run()}
              />
              <ToggleButton
                label="Bulleted list"
                size="sm"
                isPressed={editorState.isBulletList}
                isDisabled={!editor || isSending}
                onPressedChange={() => editor?.chain().focus().toggleBulletList().run()}
              />
              <ToggleButton
                label="Numbered list"
                size="sm"
                isPressed={editorState.isOrderedList}
                isDisabled={!editor || isSending}
                onPressedChange={() => editor?.chain().focus().toggleOrderedList().run()}
              />
            </div>
          )}
          <Button
            label={isSending ? `Working…${elapsedSeconds ? ` ${elapsedSeconds}s` : ''}` : 'Send'}
            type="submit"
            variant="primary"
            isLoading={isSending}
            isDisabled={editorState.isEmpty}
          />
        </div>
      </div>
      {!extraInputs && <Text type="supporting">Enter to send · Shift+Enter for a new line</Text>}
    </form>
  );
}
