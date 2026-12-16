'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Heading } from '@astryxdesign/core/Heading';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Text } from '@astryxdesign/core/Text';
import { z } from 'zod';
import type { A2aTransport } from './lib/a2a-client';
import { createConversationGate, interpretRouteReply } from './lib/chat-turns';
import type { CardPress } from './a2ui/AgentCards';
import { readChatResponse } from './lib/chat-stream';
import { RichTextComposer } from './RichTextComposer';

// Client-only: `@a2ui/react` extends HTMLElement at import, which has no server equivalent.
const AgentCards = dynamic(() => import('./a2ui/AgentCards').then((m) => m.AgentCards), {
  ssr: false,
});

/**
 * Agent chat demo — sends a message to a Mastra agent through the
 * `/api/a2a/:agentId` route handler, which either proxies via AgentBase or
 * calls the local agents app directly (per `PRECAST_LOCAL_AGENTS`). The agent id is
 * editable so the demo proves multi-agent routing.
 *
 * MEMORY: the route handler returns a `conversationId`; sending it back on the
 * next turn keeps the agent in the same thread, so it remembers what was said.
 * The browser never sees or sets the `resourceId` that scopes that memory —
 * that is derived server-side from the signed-in account (see
 * `app/lib/agent-context.ts`). Starting a new conversation drops the id and the
 * agent begins a fresh thread — though anything it recorded in working memory
 * follows the user across threads, which is the visible difference between the
 * two kinds of memory.
 *
 * CARDS: a reply may carry A2UI messages (`AgentReply.a2ui`), drawn under the
 * text by `AgentCards`. A press on a card posts `{ action }` to the same route,
 * which sends it to the agent as text on the same thread, so the agent answers
 * the press like any other turn.
 *
 * START OVER while a turn is in flight: abort asks the upstream to stop. An answer
 * already in flight still belongs to the cleared conversation. A turn
 * that finishes after a reset changes nothing here, typed message or card press
 * alike (see `lib/chat-turns.ts`).
 *
 * SCROLLING: the conversation fills the screen, the turns scroll inside it, and the
 * message box stays at its bottom. A new turn brings the log to its end. Cards
 * load client-side and grow a turn after it lands, so the log follows that
 * growth too, unless the reader has scrolled up to read.
 */
export interface ChatTurn {
  question: string;
  answer: string;
  a2ui: unknown[];
  via: A2aTransport;
}

// These options route to deployed agents with their own configured model and
// authorization. The browser never supplies provider credentials or a model override.
const modelOptions = z
  .array(
    z.object({
      label: z.string().trim().min(1).max(60),
      agentId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,127}$/),
    }),
  )
  .max(12);

function configuredModels() {
  try {
    return modelOptions.parse(JSON.parse(process.env.NEXT_PUBLIC_CHAT_MODELS ?? '[]'));
  } catch {
    return [];
  }
}

const chatModels = configuredModels();

interface AgentChatProps {
  presentation?: 'demo' | 'assistant' | 'landing';
  initial?: ChatSnapshot | undefined;
  onSave?: (snapshot: ChatSnapshot) => void;
  onReset?: () => void;
  welcome?: ReactNode;
}

export interface ChatSnapshot {
  agentId: string;
  turns: ChatTurn[];
  conversationId: string | null;
}

export function AgentChat({
  presentation = 'demo',
  initial,
  onSave,
  onReset,
  welcome,
}: AgentChatProps = {}) {
  const isAssistant = presentation === 'assistant';
  const [agentId, setAgentId] = useState(initial?.agentId ?? 'example-agent');
  const [turns, setTurns] = useState<ChatTurn[]>(initial?.turns ?? []);
  const [conversationId, setConversationId] = useState<string | null>(
    initial?.conversationId ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [streamingText, setStreamingText] = useState('');
  const activeRequest = useRef<AbortController | null>(null);
  const gate = useRef(createConversationGate());
  const logRef = useRef<HTMLDivElement>(null);
  const followEnd = useRef(true);

  useEffect(() => {
    followEnd.current = true;
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns]);

  useEffect(() => {
    const log = logRef.current;
    const content = log?.firstElementChild;
    if (!log || !content) return;
    const onScroll = () => {
      followEnd.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    };
    const growth = new ResizeObserver(() => {
      if (followEnd.current) log.scrollTop = log.scrollHeight;
    });
    log.addEventListener('scroll', onScroll);
    growth.observe(content);
    return () => {
      log.removeEventListener('scroll', onScroll);
      growth.disconnect();
    };
  }, []);

  function startNewConversation() {
    onReset?.();
    activeRequest.current?.abort();
    setStreamingText('');
    gate.current.reset();
    setConversationId(null);
    setTurns([]);
    setError(null);
    // The new conversation is not waiting on anything; the old turn's answer, if
    // it ever arrives, is dropped by the gate.
    setIsSending(false);
  }

  useEffect(() => {
    const request = activeRequest;
    const conversation = gate.current;
    return () => {
      conversation.reset();
      request.current?.abort();
    };
  }, []);

  /** One turn: `body` is either `{ text }` or `{ action }`; `question` is what the log shows. */
  async function sendTurn(body: Record<string, unknown>, question: string): Promise<boolean> {
    if (isSending) return false;
    const token = gate.current.begin();
    setIsSending(true);
    setElapsedSeconds(0);
    setStreamingText('');
    const abort = new AbortController();
    activeRequest.current = abort;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abortIfSilent = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, 45_000);
    };
    abortIfSilent();
    setError(null);
    try {
      const res = await fetch(`/api/a2a/${agentId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        // Only the conversation id travels from the browser. Identity is the
        // server's business — sending a resourceId from here would be the bug
        // this whole seam exists to prevent.
        body: JSON.stringify({ ...body, ...(conversationId ? { conversationId } : {}) }),
        signal: abort.signal,
      });
      const response = await readChatResponse(
        res,
        (seconds) => {
          abortIfSilent();
          if (gate.current.isCurrent(token)) setElapsedSeconds(seconds);
        },
        (text) => {
          abortIfSilent();
          if (gate.current.isCurrent(token)) setStreamingText(text);
        },
      );
      const outcome = interpretRouteReply(response.status, response.text);
      if (!gate.current.isCurrent(token)) return false;

      // Adopt the server's id even on a failed turn, so a retry stays in thread.
      if (outcome.conversationId) setConversationId(outcome.conversationId);
      if (outcome.kind === 'error') {
        setError(outcome.error);
        if (turns.length && outcome.conversationId) {
          onSave?.({ agentId, turns, conversationId: outcome.conversationId });
        }
        return false;
      }
      const nextTurns = [
        ...turns,
        { question, answer: outcome.answer, a2ui: outcome.a2ui, via: outcome.via },
      ];
      setTurns(nextTurns);
      onSave?.({
        agentId,
        turns: nextTurns,
        conversationId: outcome.conversationId ?? conversationId,
      });
      return true;
    } catch {
      if (gate.current.isCurrent(token)) {
        setError(
          timedOut ? 'No reply arrived. Try again.' : 'Could not reach the server. Try again.',
        );
      }
      return false;
    } finally {
      clearTimeout(timer);
      if (gate.current.isCurrent(token)) {
        setIsSending(false);
        setStreamingText('');
      }
    }
  }

  async function sendMessage(question: string): Promise<boolean> {
    return sendTurn({ text: question }, question);
  }

  async function sendPress(press: CardPress): Promise<void> {
    const label = typeof press.context.label === 'string' ? press.context.label : press.name;
    const selection =
      typeof press.context.selection === 'string' ? ` · ${press.context.selection}` : '';
    await sendTurn({ action: press }, `Pressed ${label}${selection}`);
  }

  const useLandingLayout = presentation === 'landing';
  const editingModelLocked = isSending || conversationId !== null || turns.length > 0;
  const isLanding = !isAssistant && turns.length === 0 && !streamingText;
  const [suggestion, setSuggestion] = useState<{ text: string }>();
  const Frame = isAssistant ? Card : 'section';

  return (
    <Frame className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        className={`flex min-h-0 flex-1 flex-col gap-4 ${isAssistant ? '' : useLandingLayout ? 'mx-auto w-full max-w-[48rem] px-4 py-5 sm:px-7 sm:py-7' : 'mx-auto w-full max-w-3xl py-4'} ${isLanding ? 'justify-center-safe overflow-y-auto' : ''}`}
      >
        {isLanding ? (
          <div
            className={
              useLandingLayout
                ? 'mb-2 flex flex-col items-center gap-2 text-center'
                : 'mb-2 flex flex-col gap-2'
            }
          >
            {welcome}
            <Heading
              level={2}
              className={
                useLandingLayout ? 'text-2xl leading-tight tracking-tight sm:text-3xl' : undefined
              }
            >
              What can I help you with?
            </Heading>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4">
            <Heading level={2}>Conversation</Heading>
            {turns.length > 0 && (
              <Button
                label={isAssistant ? 'New conversation' : 'Start over'}
                type="button"
                variant="secondary"
                onClick={startNewConversation}
              />
            )}
          </div>
        )}

        <div
          ref={logRef}
          role="log"
          aria-label="Conversation"
          tabIndex={0}
          className={isLanding ? 'hidden' : 'min-h-0 flex-1 overflow-y-auto'}
        >
          <div className="flex flex-col gap-3">
            {turns.map((turn, i) => (
              <div key={i} className="flex flex-col gap-2">
                <div className="min-w-0 rounded-lg border border-border p-3">
                  <Text type="supporting">You</Text>
                  <Markdown
                    density="compact"
                    headingLevelStart={4}
                    autolink="gfm"
                    contentWidth="100%"
                  >
                    {turn.question}
                  </Markdown>
                </div>
                <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3">
                  <Text type="supporting">
                    {isAssistant
                      ? 'Assistant'
                      : `Agent · ${turn.via === 'agentbase' ? 'via AgentBase proxy' : 'direct A2A'}`}
                  </Text>
                  <Markdown
                    density="compact"
                    headingLevelStart={3}
                    autolink="gfm"
                    contentWidth="100%"
                  >
                    {turn.answer}
                  </Markdown>
                  {turn.a2ui.length > 0 && <AgentCards messages={turn.a2ui} onPress={sendPress} />}
                </div>
              </div>
            ))}
            {isSending && streamingText && (
              <div
                aria-label="Assistant response in progress"
                className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3"
              >
                <Text type="supporting">Assistant</Text>
                <Markdown
                  density="compact"
                  headingLevelStart={3}
                  autolink="gfm"
                  contentWidth="100%"
                  isStreaming
                >
                  {streamingText}
                </Markdown>
              </div>
            )}
            {isAssistant && turns.length > 0 && (
              <Text type="supporting">
                The assistant works with details you share in this conversation.
              </Text>
            )}
          </div>
        </div>

        {presentation === 'landing' && chatModels.length > 0 && (
          <label className="flex items-center gap-2 self-start text-sm">
            Model
            <select
              value={agentId}
              disabled={editingModelLocked}
              onChange={(event) => setAgentId(event.target.value)}
              className="rounded border border-border bg-surface p-1"
            >
              {!chatModels.some((model) => model.agentId === 'example-agent') && (
                <option value="example-agent">Project default</option>
              )}
              {!chatModels.some((model) => model.agentId === agentId) &&
                agentId !== 'example-agent' && <option value={agentId}>Selected agent</option>}
              {chatModels.map((model) => (
                <option key={model.agentId} value={model.agentId}>
                  {model.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <RichTextComposer
          placeholder={isAssistant ? 'Ask your assistant…' : 'Type a message for the agent...'}
          isSending={isSending}
          elapsedSeconds={elapsedSeconds}
          onSend={sendMessage}
          suggestion={suggestion}
          compact={useLandingLayout}
        />
        {presentation === 'landing' && isLanding && (
          <section aria-label="Suggested prompts" className="flex flex-wrap justify-center gap-2">
            {[
              ['Make a plan', 'Help me break a goal into a practical plan.'],
              ['Explore an idea', 'Help me explore an idea and spot what I might be missing.'],
              ['Improve a draft', 'Help me revise a draft for clarity.'],
            ].map(([label, prompt]) => (
              <button
                key={label}
                type="button"
                disabled={isSending}
                onClick={() => setSuggestion({ text: prompt! })}
                className="rounded-full border border-border bg-surface px-4 py-2 text-sm hover:bg-background disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </section>
        )}

        {error && (
          <div role="alert" className="rounded-lg border border-border bg-surface p-3">
            <Text color="accent">{error}</Text>
          </div>
        )}
        {!isAssistant && (
          <details
            className={
              useLandingLayout && isLanding ? 'mx-auto w-full max-w-xs text-center' : 'max-w-xs'
            }
          >
            <summary className="cursor-pointer text-sm text-secondary">Agent settings</summary>
            <div className="pt-2">
              <TextInput
                label="Agent"
                value={agentId}
                onChange={setAgentId}
                isDisabled={presentation === 'landing' && editingModelLocked}
                placeholder="example-agent"
              />
              {presentation === 'landing' && (conversationId || turns.length > 0) && (
                <Text type="supporting">Start a new chat to select a different agent.</Text>
              )}
            </div>
          </details>
        )}
      </div>
    </Frame>
  );
}
