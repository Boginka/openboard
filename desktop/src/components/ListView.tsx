import { useState } from 'preact/hooks';
import { formatEstimate, short } from '../dates';
import { groups } from '../groups';
import type { Group } from '../groups';
import { collapsedPhases, compact, createTask, labels, openSubtasks, overview, selectedId, setCompact, setDone, subtasksOf, taskById } from '../state';
import type { Task } from '../types';
import { Check } from './common';
import { NoProjects, ScopeHeader } from './ScopeHeader';

const STATUS: Record<string, string> = { backlog: 'Backlog', todo: 'To do', doing: 'Doing', done: 'Done' };
const PRIORITY: Record<string, string> = { none: '—', low: 'Low', medium: 'Normal', high: 'High', urgent: 'Urgent' };
const LABEL_TONES: Record<string, number> = { indigo: 0, pink: 1, blue: 2, green: 3, orange: 4, teal: 5, purple: 6, red: 7 };

function range(g: Group): string {
  const starts = g.tasks.map((t) => t.startDate).filter(Boolean) as string[];
  const ends = g.tasks.map((t) => t.endDate).filter(Boolean) as string[];
  if (!starts.length) return '';
  starts.sort();
  ends.sort();
  const a = starts[0];
  const b = ends[ends.length - 1] ?? a;
  return a === b ? short(a) : `${short(a)} – ${short(b)}`;
}

function Row({ task, sub }: { task: Task; sub?: boolean }) {
  const done = task.status === 'done';
  const subs = subtasksOf.value.get(task.id) ?? [];
  const open = !!openSubtasks.value[task.id];
  const subsDone = subs.filter((s) => s.status === 'done').length;
  const spaceLabels = labels.value[task.spaceId] ?? [];
  const waits = task.predecessors.map((id) => taskById.value.get(id)).filter((p) => p && p.status !== 'done') as Task[];
  return (
    <>
      <div class={`cols list-row${done ? ' done' : ''}${sub ? ' sub' : ''}${selectedId.value === task.id ? ' selected' : ''}`}>
        <Check small done={done} label={task.title} onToggle={() => setDone(task.id, !done)} />
        <div class="title">
          {subs.length > 0 && (
            <button class="sub-toggle" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} subtasks of ${task.title}`} onClick={() => (openSubtasks.value = { ...openSubtasks.value, [task.id]: !open })}>
              {open ? '▼' : '▶'}
            </button>
          )}
          <button class="name" onClick={() => (selectedId.value = task.id)} title={task.title}>
            {task.milestone ? '⭐ ' : ''}
            {task.title}
          </button>
          {subs.length > 0 && <span class="mini">☑️ {subsDone}/{subs.length}</span>}
          {task.labelIds.map((id) => {
            const label = spaceLabels.find((l) => l.id === id);
            return label ? (
              <span key={id} class={`tag tone-${LABEL_TONES[label.color] ?? 8}`}>
                {label.name}
              </span>
            ) : null;
          })}
          {waits.length > 0 && !done && (
            <span class="mini" title={`Waits for ${waits.map((w) => w.title).join(', ')}`}>
              ⛓️ {waits.map((w) => w.key).join(', ')}
            </span>
          )}
        </div>
        <span class={`tag status ${task.status}`}>{STATUS[task.status]}</span>
        <span class="muted" style={{ fontWeight: 500 }}>
          {task.milestone ? 'milestone' : formatEstimate(task.estimateMinutes)}
        </span>
        <span class="muted">{task.startDate ? short(task.startDate) : ''}</span>
        <span style={{ fontWeight: task.deadline ? 600 : 400, color: task.late ? 'var(--red)' : task.deadline ? 'var(--ink)' : 'var(--sub)' }}>
          {task.deadline ? `${task.deadlineFlagged ? '⭐ ' : ''}${short(task.deadline)}` : sub ? '' : '—'}
        </span>
        <span class={`prio-${task.priority}`} style={{ fontSize: '13px' }}>
          {sub ? '' : PRIORITY[task.priority]}
        </span>
      </div>
      {open && subs.map((s) => <Row key={s.id} task={s} sub />)}
    </>
  );
}

function AddRow({ group }: { group: Group }) {
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState(false);
  const add = async () => {
    if (!title.trim()) return;
    await createTask({ title, projectId: group.projectId, phaseId: group.phaseId, spaceId: group.tasks[0]?.spaceId });
    setTitle('');
  };
  if (!editing)
    return (
      <button class="add-row" onClick={() => setEditing(true)}>
        + Add task to {group.label}
      </button>
    );
  return (
    <div class="add-row">
      <span aria-hidden="true">+</span>
      <input
        autoFocus
        aria-label={`New task in ${group.label}`}
        placeholder="Task title, then Enter"
        value={title}
        onInput={(e) => setTitle(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') add();
          if (e.key === 'Escape') setEditing(false);
        }}
        onBlur={() => !title && setEditing(false)}
      />
    </div>
  );
}

export function ListView() {
  const list = groups();
  if (!overview.value.projects.length && !list.length)
    return (
      <>
        <ScopeHeader />
        <NoProjects />
      </>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <ScopeHeader>
        <button class="soft-btn" aria-pressed={compact.value} onClick={() => setCompact(!compact.value)}>
          ↕️ {compact.value ? 'Roomy' : 'Compact'}
        </button>
      </ScopeHeader>
      <div class={`list${compact.value ? ' compact' : ''}`}>
        {list.map((g) => {
          const open = !collapsedPhases.value[g.id];
          const left = g.tasks.filter((t) => t.status !== 'done').length;
          return (
            <section key={g.id} class="card group">
              <button class="group-head" aria-expanded={open} onClick={() => (collapsedPhases.value = { ...collapsedPhases.value, [g.id]: open })}>
                <span class="chev">{open ? '▼' : '▶'}</span>
                <span class={`tag big tone-${g.tone}`}>
                  {g.emoji} {g.label}
                </span>
                <span class="mini" style={{ fontSize: '13px' }}>
                  {g.tasks.length} {g.tasks.length === 1 ? 'task' : 'tasks'}
                  {g.tasks.length ? (left ? ` · ${left} open` : ' · all done') : ''}
                </span>
                <span class="mini" style={{ marginLeft: 'auto', fontSize: '13px', fontWeight: 500 }}>
                  {range(g)}
                </span>
              </button>
              {open && (
                <div>
                  {g.tasks.length > 0 && (
                    <div class="cols head">
                      <span />
                      <span>TASK</span>
                      <span>STATUS</span>
                      <span>EST.</span>
                      <span>START</span>
                      <span>DEADLINE</span>
                      <span>PRIORITY</span>
                    </div>
                  )}
                  {g.tasks.map((t) => (
                    <Row key={t.id} task={t} />
                  ))}
                  <AddRow group={g} />
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
