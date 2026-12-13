'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { PrdBlueprint, PrdRecord } from '@precast/shared';
import { authClient } from './lib/auth-client';
import { AccountBar } from './AccountBar';
import { AgentChat } from './AgentChat';
import { PrdCapabilitiesPanel } from './PrdCapabilitiesPanel';

export function PrdWorkspace({ brief }: { brief: PrdBlueprint }) {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [selected, setSelected] = useState(brief.collections[0]!.id);
  const [records, setRecords] = useState<PrdRecord[]>([]);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [editing, setEditing] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [workspace, setWorkspace] = useState('');
  const [workspaceRole, setWorkspaceRole] = useState('owner');
  const [references, setReferences] = useState<Record<string, PrdRecord[]>>({});
  const collection = brief.collections.find((item) => item.id === selected)!;
  const userId = session?.user.id;
  const currentScope = `${userId}:${workspace}:${selected}`;
  const scopeRef = useRef(currentScope);
  scopeRef.current = currentScope;
  const reload = useCallback(async () => {
    if (!userId) return;
    const scope = `${userId}:${workspace}:${selected}`;
    const response = await fetch(
      `/api/project-records?collection=${encodeURIComponent(selected)}${workspace ? `&workspace=${encodeURIComponent(workspace)}` : ''}`,
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load your records.');
    const targets = [
      ...new Set(
        collection.fields.filter((f) => f.type === 'reference').map((f) => f.referenceCollection!),
      ),
    ];
    const options: Record<string, PrdRecord[]> = {};
    for (const target of targets) {
      const response = await fetch(
        `/api/project-records?collection=${encodeURIComponent(target)}${workspace ? `&workspace=${encodeURIComponent(workspace)}` : ''}`,
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not load linked records.');
      options[target] = body.records;
    }
    if (scopeRef.current === scope) {
      setRecords(result.records);
      setReferences(options);
    }
  }, [selected, userId, workspace, collection]);
  useEffect(() => {
    setRecords([]);
    setReferences({});
    setValues({});
    setEditing(undefined);
    setError(null);
    void reload().catch((e: Error) => setError(e.message));
  }, [reload]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const data = Object.fromEntries(
      collection.fields.flatMap((field) => {
        const raw = values[field.id];
        if (!field.required && field.type !== 'boolean' && (raw === undefined || raw === ''))
          return [];
        const value =
          field.type === 'boolean'
            ? raw === true
            : field.type === 'number'
              ? Number(raw)
              : String(raw ?? '');
        return [[field.id, value]];
      }),
    );
    try {
      const response = await fetch('/api/project-records', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          collection: selected,
          data,
          ...(editing ? { id: editing } : {}),
          ...(workspace ? { workspace } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save your changes.');
      setValues({});
      setEditing(undefined);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/project-records', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ collection: selected, id, ...(workspace ? { workspace } : {}) }),
      });
      if (!response.ok) throw new Error('Could not delete that record.');
      if (editing === id) {
        setEditing(undefined);
        setValues({});
      }
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (isPending) return <Text type="supporting">Checking your account…</Text>;
  if (!session)
    return (
      <Card>
        <div className="flex flex-col gap-4">
          <Heading level={2}>Your workspace starts here</Heading>
          <Text>
            Sign in or create an account to manage your records and work with your assistant.
          </Text>
          <Button label="Sign in" variant="primary" onClick={() => router.push('/sign-in')} />
        </div>
      </Card>
    );

  const visible = records.filter((record) =>
    Object.values(record.data).join(' ').toLowerCase().includes(search.toLowerCase()),
  );
  const totalField = collection.fields.find((field) => field.id === collection.totalField);
  const total =
    totalField &&
    visible.reduce((sum, record) => {
      const value = record.data[totalField.id];
      return sum + (typeof value === 'number' ? value : 0);
    }, 0);
  return (
    <div className="flex min-h-0 flex-col gap-6">
      <AccountBar email={session.user.email} />
      <PrdCapabilitiesPanel
        brief={brief}
        workspace={workspace}
        onWorkspace={(id, role) => {
          setWorkspace(id);
          setWorkspaceRole(role);
        }}
      />
      <nav aria-label="Collections" className="flex flex-wrap gap-2">
        {brief.collections.map((item) => (
          <Button
            key={item.id}
            label={item.label}
            variant={selected === item.id ? 'primary' : 'secondary'}
            onClick={() => setSelected(item.id)}
          />
        ))}
      </nav>
      {error && (
        <div role="alert" className="rounded-lg border border-border bg-surface p-3">
          <Text color="accent">{error}</Text>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="flex flex-col gap-4 lg:col-span-2" aria-label={collection.label}>
          <div className="flex items-center justify-between gap-4">
            <Heading level={2}>{collection.label}</Heading>
            <Text type="supporting">{records.length} saved</Text>
          </div>
          <TextInput
            label={`Search ${collection.label.toLowerCase()}`}
            value={search}
            onChange={setSearch}
          />
          {totalField && total !== undefined && (
            <Text type="supporting">
              {totalField.label} total for shown records:{' '}
              {new Intl.NumberFormat(undefined, { maximumSignificantDigits: 12 }).format(total)}
            </Text>
          )}
          {visible.length === 0 && (
            <Card>
              <Text>
                {records.length
                  ? 'No matching records.'
                  : `No ${collection.label.toLowerCase()} yet. Add your first one.`}
              </Text>
            </Card>
          )}
          {visible.map((record) => (
            <Card key={record.id}>
              <article className="flex flex-col gap-3">
                {collection.fields.map((field) => (
                  <div key={field.id} className="flex flex-wrap justify-between gap-2">
                    <Text type="supporting">{field.label}</Text>
                    <Text>
                      {typeof record.data[field.id] === 'boolean'
                        ? record.data[field.id]
                          ? 'Yes'
                          : 'No'
                        : String(record.data[field.id] ?? '—')}
                    </Text>
                  </div>
                ))}
                <div className="flex gap-2">
                  <Button
                    label={`Edit ${collection.singular.toLowerCase()}`}
                    variant="secondary"
                    isDisabled={workspaceRole === 'viewer'}
                    onClick={() => {
                      setEditing(record.id);
                      setValues(
                        Object.fromEntries(
                          Object.entries(record.data).map(([key, value]) => [
                            key,
                            typeof value === 'boolean' ? value : String(value),
                          ]),
                        ),
                      );
                    }}
                  />
                  <Button
                    label={`Delete ${collection.singular.toLowerCase()}`}
                    variant="secondary"
                    isDisabled={busy || workspaceRole === 'viewer'}
                    onClick={() => void remove(record.id)}
                  />
                </div>
              </article>
            </Card>
          ))}
        </section>
        <Card>
          <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
            <Heading level={2}>
              {editing ? 'Edit' : 'Add'} {collection.singular.toLowerCase()}
            </Heading>
            {collection.fields.map((field) =>
              field.type === 'reference' ? (
                <label key={field.id} className="flex flex-col gap-2 text-sm">
                  {field.label}
                  <select
                    aria-label={field.label}
                    required={field.required}
                    value={String(values[field.id] ?? '')}
                    onChange={(e) => setValues((v) => ({ ...v, [field.id]: e.target.value }))}
                    className="rounded-lg border border-border bg-surface p-3 text-primary"
                  >
                    <option value="">Choose linked record…</option>
                    {(references[field.referenceCollection!] ?? []).map((record) => (
                      <option key={record.id} value={record.id}>
                        {String(Object.values(record.data)[0] ?? record.id)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : field.type === 'choice' ? (
                <label key={field.id} className="flex flex-col gap-2 text-sm">
                  {field.label}
                  <select
                    aria-label={field.label}
                    required={field.required}
                    value={String(values[field.id] ?? '')}
                    onChange={(e) => setValues((v) => ({ ...v, [field.id]: e.target.value }))}
                    className="rounded-lg border border-border bg-surface p-3 text-primary"
                  >
                    <option value="">Choose…</option>
                    {field.choices.map((choice) => (
                      <option key={choice}>{choice}</option>
                    ))}
                  </select>
                </label>
              ) : field.type === 'boolean' ? (
                <label key={field.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={values[field.id] === true}
                    onChange={(e) => setValues((v) => ({ ...v, [field.id]: e.target.checked }))}
                  />
                  {field.label}
                </label>
              ) : field.type === 'number' || field.type === 'date' ? (
                <label key={field.id} className="flex flex-col gap-2 text-sm">
                  {field.label}
                  <input
                    aria-label={field.label}
                    type={field.type}
                    required={field.required}
                    step={field.type === 'number' ? 'any' : undefined}
                    value={String(values[field.id] ?? '')}
                    onChange={(e) => setValues((v) => ({ ...v, [field.id]: e.target.value }))}
                    className="rounded-lg border border-border bg-surface p-3 text-primary"
                  />
                </label>
              ) : (
                <TextInput
                  key={field.id}
                  label={field.label}
                  value={String(values[field.id] ?? '')}
                  onChange={(value) => setValues((v) => ({ ...v, [field.id]: value }))}
                  isRequired={field.required}
                />
              ),
            )}
            <Button
              label={editing ? 'Save changes' : `Add ${collection.singular.toLowerCase()}`}
              variant="primary"
              type="submit"
              isLoading={busy}
              isDisabled={workspaceRole === 'viewer'}
            />
            {editing && (
              <Button
                label="Cancel edit"
                variant="secondary"
                onClick={() => {
                  setEditing(undefined);
                  setValues({});
                }}
              />
            )}
          </form>
        </Card>
      </div>
      <section
        aria-label="Assistant"
        className="flex h-[32rem] min-h-0 flex-col gap-3 rounded-xl border border-border p-4"
      >
        <Heading level={2}>{brief.title} assistant</Heading>
        <Text type="supporting">{brief.agentJob}</Text>
        <AgentChat presentation="assistant" />
      </section>
    </div>
  );
}
