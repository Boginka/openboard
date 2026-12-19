import { useEffect, useRef, useState } from 'preact/hooks';
import { api, backupNow } from '../api';
import { formatEstimate, short } from '../dates';
import { commandOpen, createTask, error, newTaskDefaults, overview, projectById, projectId, screen, selectedId, setTheme, spaceById, spaceId, taskById, taskPlace, today } from '../state';
import type { QuickAdd } from '../types';
import { Modal } from './common';
import { dialog } from './Dialogs';

interface Item {
  id: string;
  label: string;
  hint?: string;
  run: () => void | Promise<void>;
}

/// Ctrl+K: type a task to add it ("Write PRD 2d fri #Nimbus"), or search and jump anywhere.
export function CommandBar() {
  const [text, setText] = useState('');
  const [quick, setQuick] = useState<QuickAdd | null>(null);
  const [hits, setHits] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = () => {
    commandOpen.value = false;
  };

  useEffect(() => {
    const query = text.trim();
    if (!query) {
      setQuick(null);
      setHits([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setQuick(await api.parseQuickAdd(query, today.value));
      } catch {
        setQuick(null);
      }
      try {
        setHits(await api.search(query));
      } catch {
        setHits([]);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => setIndex(0), [text]);

  const q = text.trim().toLowerCase();
  const items: Item[] = [];
  if (quick && quick.title) {
    items.push({
      id: 'add',
      label: `Add “${quick.title}”`,
      hint: 'Enter',
      run: async () => {
        const defaults = newTaskDefaults();
        const placed = quick.projectId || quick.spaceId;
        close();
        const change = await createTask({
          title: quick.title,
          projectId: placed ? quick.projectId : defaults.projectId,
          spaceId: placed ? quick.spaceId : defaults.spaceId,
          startDate: quick.startDate ?? (quick.estimateMinutes ? today.value : null),
          estimateMinutes: quick.estimateMinutes,
          deadline: quick.deadline,
          deadlineFlagged: quick.deadlineFlagged,
          milestone: quick.milestone,
        });
        if (change) error.value = null;
      },
    });
  }
  for (const id of hits.slice(0, 8)) {
    const t = taskById.value.get(id);
    if (t) items.push({ id, label: `${t.status === 'done' ? '✓ ' : ''}${t.title}`, hint: `${t.key} · ${taskPlace(t)}`, run: () => ((selectedId.value = id), close()) });
  }
  const { spaces, projects } = overview.value;
  for (const p of projects.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, 4))
    items.push({ id: p.id, label: `${p.emoji} ${p.name}`, hint: 'Project', run: () => ((projectId.value = p.id), (spaceId.value = null), screen.value === 'today' && (screen.value = 'timeline'), close()) });
  for (const s of spaces.filter((s) => !q || s.name.toLowerCase().includes(q)).slice(0, 3))
    items.push({ id: s.id, label: `${s.emoji} ${s.name}`, hint: 'Space', run: () => ((spaceId.value = s.id), (projectId.value = null), screen.value === 'today' && (screen.value = 'list'), close()) });
  const commands: Item[] = [
    { id: 'go-today', label: '🌅 Go to Today', run: () => ((screen.value = 'today'), close()) },
    { id: 'go-timeline', label: '📊 Go to Timeline', run: () => ((screen.value = 'timeline'), close()) },
    { id: 'go-list', label: '📋 Go to List', run: () => ((screen.value = 'list'), close()) },
    { id: 'go-board', label: '🗂️ Go to Board', run: () => ((screen.value = 'board'), close()) },
    { id: 'new-space', label: '✨ New Space', run: () => ((dialog.value = { kind: 'space' }), close()) },
    {
      id: 'new-project',
      label: '📦 New Project',
      run: () => {
        const space = (projectId.value && projectById.value.get(projectId.value)?.spaceId) || spaceId.value || spaces[0]?.id;
        dialog.value = space ? { kind: 'project', spaceId: space } : { kind: 'space' };
        close();
      },
    },
    { id: 'dark', label: '🌙 Dark appearance', run: () => (setTheme('dark'), close()) },
    { id: 'light', label: '☀️ Light appearance', run: () => (setTheme('light'), close()) },
    { id: 'auto', label: '🌓 Follow Windows appearance', run: () => (setTheme('system'), close()) },
    {
      id: 'backup',
      label: '💾 Back up now',
      run: async () => {
        close();
        const folder = await backupNow();
        error.value = folder ? `Backup saved in ${folder}` : 'Backups run in the desktop app.';
      },
    },
  ];
  items.push(...commands.filter((c) => !q || c.label.toLowerCase().includes(q)));

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[index]?.run();
    }
  };

  const defaults = newTaskDefaults();
  const where = quick?.projectId
    ? projectById.value.get(quick.projectId)
    : quick?.spaceId
      ? spaceById.value.get(quick.spaceId)
      : defaults.projectId
        ? projectById.value.get(defaults.projectId)
        : defaults.spaceId
          ? spaceById.value.get(defaults.spaceId)
          : null;

  return (
    <Modal onClose={close} label="Search or add a task">
      <div class="command">
        <input
          ref={input}
          class="big"
          autoFocus
          aria-label="Search or add a task"
          placeholder="Search, or add a task: “Write PRD 2d fri #Nimbus”"
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={onKey}
        />
        {quick && quick.title ? (
          <div class="preview" aria-label="What Enter adds">
            <span class="tag tone-2">✅ {quick.title}</span>
            {quick.estimateMinutes ? <span class="tag tone-8">⏱️ {formatEstimate(quick.estimateMinutes)}</span> : null}
            {quick.startDate ? <span class="tag tone-8">▶ {short(quick.startDate)}</span> : null}
            {quick.deadline ? <span class="tag tone-4">{quick.deadlineFlagged ? '⭐' : '⚑'} due {short(quick.deadline)}</span> : quick.deadlineFlagged ? <span class="tag tone-4">⭐</span> : null}
            {quick.milestone ? <span class="tag tone-6">◆ milestone</span> : null}
            {where ? <span class="tag tone-0">{`${where.emoji} ${where.name}`}</span> : null}
          </div>
        ) : (
          <div class="hint">2h, 3d for an estimate · today, fri, 2027-02-01 to plan it · due fri for a deadline · ! to star it · #Space or #Project</div>
        )}
        <div class="results" role="listbox">
          {items.map((item, i) => (
            <button key={item.id} role="option" aria-selected={i === index} class={`result${i === index ? ' on' : ''}`} onMouseEnter={() => setIndex(i)} onClick={() => item.run()}>
              {item.label}
              {item.hint && <span class="mini">{item.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
