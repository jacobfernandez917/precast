'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';

const resources = {
  'project-checklist': {
    title: 'Project checklist',
    description: 'Track the deliverables that make a project ready to share.',
  },
  'workspace-guide': {
    title: 'Workspace guide',
    description: 'Find your chats by message or project, and keep references open while you work.',
  },
  'budget-estimate': {
    title: 'Budget estimate',
    description: 'Multiply quantity by unit cost to estimate a line item.',
  },
};

type Resource = keyof typeof resources;
type WorkTab = { id: number; content: { resource: Resource } | { url: string } | undefined };

const resourceKeys = Object.keys(resources) as Resource[];

function ResourceView({ resource }: { resource: Resource }) {
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState('0');

  return (
    <section className="grid gap-3">
      <Heading level={3}>{resources[resource].title}</Heading>
      <p className="text-sm">{resources[resource].description}</p>
      {resource === 'project-checklist' && (
        <ul className="grid gap-2">
          {['Confirm the project scope', 'Review the draft', 'Verify the final result'].map(
            (item) => (
              <li key={item}>
                <label className="flex gap-2">
                  <input type="checkbox" />
                  {item}
                </label>
              </li>
            ),
          )}
        </ul>
      )}
      {resource === 'budget-estimate' && (
        <div className="grid gap-2">
          <label className="grid gap-1">
            Quantity
            <input
              className="rounded border border-border p-2"
              type="number"
              min="0"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            Unit cost
            <input
              className="rounded border border-border p-2"
              type="number"
              min="0"
              step="0.01"
              value={unitCost}
              onChange={(event) => setUnitCost(event.target.value)}
            />
          </label>
          <output aria-label="Estimated total">
            Estimated total{' '}
            {new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(
              Math.max(0, Number(quantity) || 0) * Math.max(0, Number(unitCost) || 0),
            )}
          </output>
        </div>
      )}
    </section>
  );
}

export function AssistantWorkbench({
  navigation,
  children,
}: {
  navigation: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [tabs, setTabs] = useState<WorkTab[]>([]);
  const [selected, setSelected] = useState<number>();
  const [invalidAddress, setInvalidAddress] = useState(false);
  const nextId = useRef(0);
  const openButton = useRef<HTMLButtonElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tab = tabs.find(({ id }) => id === selected);

  function addTab(content?: WorkTab['content']) {
    const id = nextId.current++;
    setTabs([...tabs, { id, content }]);
    setSelected(id);
    setInvalidAddress(false);
    setOpen(true);
    requestAnimationFrame(() =>
      tabsRef.current?.querySelector<HTMLButtonElement>(`#work-tab-${id}`)?.focus(),
    );
  }

  function selectTab(id: number) {
    setSelected(id);
    setInvalidAddress(false);
    requestAnimationFrame(() =>
      tabsRef.current?.querySelector<HTMLButtonElement>(`#work-tab-${id}`)?.focus(),
    );
  }

  function closeTab(id: number) {
    const index = tabs.findIndex((item) => item.id === id);
    const remaining = tabs.filter((item) => item.id !== id);
    setTabs(remaining);
    if (!remaining.length) {
      setSelected(undefined);
      setOpen(false);
      openButton.current?.focus();
    } else {
      selectTab(
        remaining.find((item) => item.id === selected)?.id ??
          remaining[Math.min(index, remaining.length - 1)]!.id,
      );
    }
  }

  function openAddress(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get('address') ?? '').trim();
    const resource = resourceKeys.find((key) => key === address);
    const replace = (content: WorkTab['content']) => {
      setInvalidAddress(false);
      setTabs(tabs.map((item) => (item.id === id ? { id, content } : item)));
    };
    if (resource) return replace({ resource });
    try {
      const url = new URL(address);
      if (url.protocol === 'https:' && !url.username && !url.password) {
        return replace({ url: url.href });
      }
    } catch {
      // Invalid and unsupported addresses share one form error.
    }
    setInvalidAddress(true);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
        {navigation}
        <button
          ref={openButton}
          type="button"
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          aria-expanded={open}
          aria-controls="assistant-work-area"
          onClick={() => (tabs.length ? setOpen(!open) : addTab())}
        >
          {open ? 'Hide work area' : 'Open work area'}
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div className={open ? 'hidden lg:contents' : 'contents'}>{children}</div>
        <aside
          id="assistant-work-area"
          aria-label="Work area"
          hidden={!open}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              openButton.current?.focus();
            }
          }}
          className="absolute inset-0 z-20 overflow-auto bg-surface p-4 lg:relative lg:w-[22rem] lg:shrink-0 lg:border-l lg:border-border lg:p-5"
        >
          <div className="flex flex-wrap justify-between gap-2">
            <Heading level={2}>Work area</Heading>
            <Button label="New tab" onClick={() => addTab()} />
          </div>
          <div
            ref={tabsRef}
            role="tablist"
            aria-label="Work tabs"
            className="my-3 flex flex-wrap gap-2"
          >
            {tabs.map(({ id, content }, index) => (
              <button
                key={id}
                type="button"
                id={`work-tab-${id}`}
                role="tab"
                tabIndex={selected === id ? 0 : -1}
                aria-selected={selected === id}
                aria-controls={`work-panel-${id}`}
                className="max-w-full truncate rounded border border-border px-2 py-1 text-sm aria-selected:bg-background aria-selected:font-semibold"
                onClick={() => selectTab(id)}
                onKeyDown={(event) => {
                  if (event.key === 'Delete') {
                    event.preventDefault();
                    closeTab(id);
                  }
                  const offset =
                    event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                  if (offset) {
                    event.preventDefault();
                    selectTab(tabs[(index + offset + tabs.length) % tabs.length]!.id);
                  }
                }}
              >
                {content
                  ? 'resource' in content
                    ? resources[content.resource].title
                    : new URL(content.url).hostname
                  : 'Untitled'}
              </button>
            ))}
          </div>
          {tab && (
            <Button label="Close tab" size="sm" variant="ghost" onClick={() => closeTab(tab.id)} />
          )}
          {tabs.map(({ id, content }) => (
            <div
              key={id}
              id={`work-panel-${id}`}
              role="tabpanel"
              aria-labelledby={`work-tab-${id}`}
              hidden={selected !== id}
              className="mt-4"
            >
              {content ? (
                'resource' in content ? (
                  <ResourceView resource={content.resource} />
                ) : (
                  <a
                    className="break-all underline"
                    href={content.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open {content.url} in a browser tab
                  </a>
                )
              ) : (
                <>
                  <form className="grid gap-2" onSubmit={(event) => openAddress(event, id)}>
                    <label className="grid gap-1 text-sm">
                      Address
                      <input
                        name="address"
                        className="rounded border border-border bg-background p-2"
                        placeholder="HTTPS URL or workspace-guide"
                        required
                      />
                    </label>
                    <Button label="Open address" type="submit" />
                    {invalidAddress && (
                      <p role="alert" className="text-sm">
                        Enter an HTTPS URL or a resource name.
                      </p>
                    )}
                  </form>
                  <div className="mt-4 grid gap-2">
                    <Heading level={3}>Tools</Heading>
                    <Button
                      label="Budget estimate"
                      onClick={() => addTab({ resource: 'budget-estimate' })}
                    />
                    <Heading level={3}>Suggested resources</Heading>
                    {resourceKeys
                      .filter((resource) => resource !== 'budget-estimate')
                      .map((resource) => (
                        <Button
                          key={resource}
                          label={resources[resource].title}
                          onClick={() => addTab({ resource })}
                        />
                      ))}
                  </div>
                </>
              )}
            </div>
          ))}
        </aside>
      </div>
    </>
  );
}
