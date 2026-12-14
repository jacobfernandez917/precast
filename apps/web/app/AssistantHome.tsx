'use client';

import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { z } from 'zod';
import { Text } from '@astryxdesign/core/Text';
import { AgentChat, type ChatSnapshot } from './AgentChat';
import { AssistantWorkbench } from './AssistantWorkbench';

const savedChats = z
  .array(
    z.object({
      id: z.string(),
      agentId: z.string(),
      project: z.string(),
      conversationId: z.string().nullable(),
      turns: z.array(
        z.object({
          question: z.string(),
          answer: z.string(),
          a2ui: z.array(z.unknown()),
          via: z.enum(['agentbase', 'direct']),
        }),
      ),
    }),
  )
  .max(30);
type SavedChat = z.infer<typeof savedChats>[number];
const newId = () => crypto.randomUUID();

export function AssistantHome({ userId, name }: { userId: string; name: string }) {
  const storageKey = `precast:assistant-chats:v1:${userId}`;
  const [chats, setChats] = useState<SavedChat[]>([]);
  const [active, setActive] = useState<SavedChat>();
  const [draft, setDraft] = useState('new');
  const [ready, setReady] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [project, setProject] = useState('');
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    try {
      setChats(savedChats.parse(JSON.parse(localStorage.getItem(storageKey) ?? '[]')));
    } catch {
      setStorageError(true);
    }
    setDraft(newId());
    setReady(true);
  }, [storageKey]);

  function writeChat(snapshot: ChatSnapshot) {
    const id = active?.id ?? draft;
    const saved = { ...snapshot, id, project: project.trim().slice(0, 80) };
    const next = [saved, ...chats.filter((chat) => chat.id !== id)].slice(0, 30);
    setChats(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setStorageError(true);
    }
  }

  function startNewChat() {
    setActive(undefined);
    setDraft(newId());
  }

  const visibleChats = new Map<string, SavedChat[]>();
  for (const chat of chats) {
    const group = chat.project ?? '';
    const text = [group, ...chat.turns.map((turn) => turn.question + ' ' + turn.answer)].join(' ');
    if (!text.toLowerCase().includes(filter.trim().toLowerCase())) continue;
    visibleChats.set(group, [...(visibleChats.get(group) ?? []), chat]);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface">
      <AssistantWorkbench
        navigation={
          <div className="flex items-center gap-2">
            <Button label="New chat" size="sm" variant="primary" onClick={startNewChat} />
            <Button
              label={historyOpen ? 'Hide chats' : 'Chats'}
              size="sm"
              variant="ghost"
              onClick={() => setHistoryOpen(!historyOpen)}
            />
          </div>
        }
      >
        <div
          className="relative flex min-h-0 min-w-0 flex-1"
          style={{ background: 'var(--color-background-muted)' }}
        >
          {historyOpen && (
            <aside
              aria-label="Chat history"
              className="absolute inset-y-0 left-0 z-10 flex w-64 max-w-full flex-col gap-3 overflow-y-auto border-r border-border bg-surface p-4 shadow-lg lg:relative lg:shadow-none"
            >
              <label className="grid gap-1 text-sm">
                Search chats
                <input
                  className="rounded border border-border bg-background p-2"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Project for this chat
                <input
                  className="rounded border border-border bg-background p-2"
                  maxLength={80}
                  value={project}
                  onChange={(event) => setProject(event.target.value)}
                />
              </label>
              {[...visibleChats].map(([group, entries]) => (
                <section
                  className="grid gap-1 border-t border-border pt-2"
                  key={group}
                  aria-label={group || 'Ungrouped'}
                >
                  <Text type="supporting">{group || 'Ungrouped'}</Text>
                  {entries.map((chat) => (
                    <button
                      key={chat.id}
                      type="button"
                      aria-current={chat.id === (active?.id ?? draft)}
                      className="truncate rounded p-2 text-left text-sm hover:bg-background aria-current:bg-background"
                      onClick={() => {
                        setActive(chat);
                        setProject(chat.project ?? '');
                        setHistoryOpen(false);
                      }}
                    >
                      {chat.turns[0]?.question}
                    </button>
                  ))}
                </section>
              ))}
              {!visibleChats.size && (
                <Text type="supporting">
                  {filter ? 'No matching chats.' : 'No saved chats yet.'}
                </Text>
              )}
              {storageError && (
                <p role="status" className="text-sm">
                  Chat history could not be saved or loaded on this device.
                </p>
              )}
            </aside>
          )}
          {ready ? (
            <AgentChat
              key={active?.id ?? draft}
              initial={active}
              presentation="landing"
              welcome={<p className="text-sm font-medium text-secondary">Hello, {name}</p>}
              onSave={writeChat}
              onReset={startNewChat}
            />
          ) : (
            <p role="status" className="m-auto">
              Loading chat…
            </p>
          )}
        </div>
      </AssistantWorkbench>
    </div>
  );
}
