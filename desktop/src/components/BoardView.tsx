import { useState } from 'preact/hooks';
import { formatEstimate, short } from '../dates';
import { overview, phaseById, phaseTone, scopeTasks, selectedId, subtasksOf, taskById, updateTask } from '../state';
import type { Status, Task } from '../types';
import { NoProjects, ScopeHeader } from './ScopeHeader';

const COLUMNS: { status: Status; name: string; emoji: string }[] = [
  { status: 'backlog', name: 'Backlog', emoji: '📥' },
  { status: 'todo', name: 'To do', emoji: '📝' },
  { status: 'doing', name: 'Doing', emoji: '⚡' },
  { status: 'done', name: 'Done', emoji: '✅' },
];

function Card({ task, dragging, onDragStart }: { task: Task; dragging: boolean; onDragStart: () => void }) {
  const phase = task.phaseId ? phaseById.value.get(task.phaseId) : null;
  const subs = subtasksOf.value.get(task.id) ?? [];
  const subsDone = subs.filter((s) => s.status === 'done').length;
  const done = task.status === 'done';
  const index = COLUMNS.findIndex((c) => c.status === task.status);
  const next = COLUMNS[index + 1];
  const waits = !done && task.predecessors.some((id) => taskById.value.get(id)?.status !== 'done');
  return (
    <div
      class={`card board-card${done ? ' done' : ''}${dragging ? ' dragging' : ''}${selectedId.value === task.id ? ' selected' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer?.setData('text/plain', task.id);
        onDragStart();
      }}
      onClick={() => (selectedId.value = task.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && (selectedId.value = task.id)}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {phase && (
          <span class={`tag tone-${phaseTone(phase.id)}`}>
            {phase.emoji} {phase.name}
          </span>
        )}
        <span class="mini" style={{ marginLeft: 'auto' }}>
          {task.key}
        </span>
      </div>
      <div class="t">
        {task.milestone ? '⭐ ' : ''}
        {task.title}
      </div>
      {subs.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div class="progress" aria-hidden="true">
            <div style={{ width: `${Math.round((subsDone / subs.length) * 100)}%` }} />
          </div>
          <span class="mini">
            {subsDone}/{subs.length}
          </span>
        </div>
      )}
      <div class="meta">
        {task.estimateMinutes ? <span>⏱️ {formatEstimate(task.estimateMinutes)}</span> : null}
        {task.deadline && (
          <span style={{ color: task.late ? 'var(--red)' : 'var(--amber)', fontWeight: 600 }}>
            {task.deadlineFlagged ? '⭐ ' : ''}
            {short(task.deadline)}
          </span>
        )}
        {waits && <span title="Waits for another task">⛓️ waits</span>}
        <button
          class="chip"
          style={{ marginLeft: 'auto' }}
          onClick={(e) => {
            e.stopPropagation();
            updateTask({ id: task.id, status: next ? next.status : 'todo' });
          }}
        >
          {next ? `${next.name} →` : '↺ Reopen'}
        </button>
      </div>
    </div>
  );
}

export function BoardView() {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const tasks = scopeTasks.value.filter((t) => !t.parentId);
  if (!overview.value.projects.length && !tasks.length)
    return (
      <>
        <ScopeHeader />
        <NoProjects />
      </>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <ScopeHeader />
      <div class="board">
        {COLUMNS.map((col) => {
          const cards = tasks.filter((t) => t.status === col.status).sort((a, b) => a.sortOrder - b.sortOrder);
          const minutes = cards.reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0);
          return (
            <section
              key={col.status}
              class={`column${over === col.status ? ' over' : ''}`}
              aria-label={col.name}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(col.status);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer?.getData('text/plain') || dragId;
                setOver(null);
                setDragId(null);
                const task = tasks.find((t) => t.id === id);
                if (task && task.status !== col.status) updateTask({ id: task.id, status: col.status });
              }}
            >
              <div class="column-head">
                <span aria-hidden="true">{col.emoji}</span>
                <h2>{col.name}</h2>
                <span class="mini" style={{ fontSize: '13px' }}>
                  {cards.length}
                </span>
                <span class="mini" style={{ marginLeft: 'auto' }}>
                  {formatEstimate(minutes)}
                </span>
              </div>
              {cards.map((t) => (
                <Card key={t.id} task={t} dragging={dragId === t.id} onDragStart={() => setDragId(t.id)} />
              ))}
            </section>
          );
        })}
      </div>
      <div class="legend">
        <span>Drag cards between columns, or use the button on a card to move it on.</span>
      </div>
    </div>
  );
}
