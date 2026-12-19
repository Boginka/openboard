import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { formatEstimate, parseEstimate, short } from '../dates';
import { addDependency, attempt, createTask, labels, loadLabels, overview, selectedId, setDone, subtasksOf, taskById, tasks, updateTask } from '../state';
import type { HistoryEntry, Priority, Status, Task } from '../types';
import { Check } from './common';

const LABEL_COLORS = ['blue', 'pink', 'green', 'orange', 'indigo', 'teal', 'purple', 'red'];
const LABEL_TONES: Record<string, number> = { indigo: 0, pink: 1, blue: 2, green: 3, orange: 4, teal: 5, purple: 6, red: 7 };

/// The inspector for one task, on the right. Text saves on Enter or when the field loses focus;
/// everything else saves at once.
export function TaskPanel() {
  const id = selectedId.value;
  const task = id ? taskById.value.get(id) : null;
  useEffect(() => {
    if (!id) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && (selectedId.value = null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [id]);
  if (!task) return null;
  return (
    <>
      <div class="scrim" onClick={() => (selectedId.value = null)} />
      <aside class="panel" aria-label={`Task ${task.title}`}>
        <Panel key={task.id} task={task} />
      </aside>
    </>
  );
}

function Panel({ task }: { task: Task }) {
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [estimate, setEstimate] = useState(formatEstimate(task.estimateMinutes));
  const [estimateError, setEstimateError] = useState(false);
  const [newSub, setNewSub] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => setEstimate(formatEstimate(task.estimateMinutes)), [task.estimateMinutes]);
  useEffect(() => {
    if (!labels.value[task.spaceId]) loadLabels(task.spaceId);
  }, [task.spaceId]);
  useEffect(() => {
    if (showHistory) api.history(task.id).then(setHistory);
  }, [showHistory, task]);

  const done = task.status === 'done';
  const projects = overview.value.projects.filter((p) => p.spaceId === task.spaceId);
  const phases = overview.value.phases.filter((p) => p.projectId === task.projectId);
  const subs = subtasksOf.value.get(task.id) ?? [];
  const preds = task.predecessors.map((id) => taskById.value.get(id)).filter(Boolean) as Task[];
  const succs = task.successors.map((id) => taskById.value.get(id)).filter(Boolean) as Task[];
  const linkable = tasks.value.filter((t) => t.id !== task.id && !t.parentId && !task.predecessors.includes(t.id) && t.status !== 'done');
  const spaceLabels = labels.value[task.spaceId] ?? [];

  const saveTitle = () => title.trim() && title !== task.title && updateTask({ id: task.id, title });
  const saveNotes = () => notes !== task.notes && updateTask({ id: task.id, notes });
  const saveEstimate = () => {
    if (!estimate.trim()) {
      setEstimateError(false);
      if (task.estimateMinutes) updateTask({ id: task.id, estimateMinutes: null });
      return;
    }
    const minutes = parseEstimate(estimate);
    setEstimateError(minutes === null);
    if (minutes !== null && minutes !== task.estimateMinutes) updateTask({ id: task.id, estimateMinutes: minutes });
  };
  const toggleLabel = (labelId: string) => {
    const next = task.labelIds.includes(labelId) ? task.labelIds.filter((l) => l !== labelId) : [...task.labelIds, labelId];
    attempt(() => api.setLabels(task.id, next));
  };
  const addLabel = async () => {
    if (!newLabel.trim()) return;
    const color = LABEL_COLORS[spaceLabels.length % LABEL_COLORS.length];
    const label = await attempt(() => api.createLabel(task.spaceId, newLabel, color));
    setNewLabel('');
    await loadLabels(task.spaceId);
    if (label) await attempt(() => api.setLabels(task.id, [...task.labelIds, label.id]));
  };

  return (
    <>
      <div class="panel-head">
        <Check done={done} label={task.title} onToggle={() => setDone(task.id, !done)} />
        <span class="key">{task.key}</span>
        {task.late && !done && <span class="tag tone-7">Late</span>}
        <button class="icon-btn" style={{ marginLeft: 'auto' }} aria-label="Close" onClick={() => (selectedId.value = null)}>
          ✕
        </button>
      </div>
      <div class="panel-body">
        <input
          class="title-input"
          aria-label="Title"
          value={title}
          onInput={(e) => setTitle(e.currentTarget.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        />
        <div class="fields">
          <label for="f-status">Status</label>
          <select id="f-status" class="field" value={task.status} onChange={(e) => updateTask({ id: task.id, status: e.currentTarget.value as Status })}>
            <option value="backlog">Backlog</option>
            <option value="todo">To do</option>
            <option value="doing">Doing</option>
            <option value="done">Done</option>
          </select>

          <label for="f-priority">Priority</label>
          <select id="f-priority" class="field" value={task.priority} onChange={(e) => updateTask({ id: task.id, priority: e.currentTarget.value as Priority })}>
            <option value="none">None</option>
            <option value="low">Low</option>
            <option value="medium">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>

          {!task.parentId && (
            <>
              <label for="f-project">Project</label>
              <select id="f-project" class="field" value={task.projectId ?? ''} onChange={(e) => updateTask({ id: task.id, projectId: e.currentTarget.value || null })}>
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.emoji} {p.name}
                  </option>
                ))}
              </select>

              <label for="f-phase">Phase</label>
              <select id="f-phase" class="field" value={task.phaseId ?? ''} disabled={!phases.length} onChange={(e) => updateTask({ id: task.id, phaseId: e.currentTarget.value || null })}>
                <option value="">None</option>
                {phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.emoji} {p.name}
                  </option>
                ))}
              </select>
            </>
          )}

          <label for="f-start">Start</label>
          <div class="inline">
            <input id="f-start" type="date" class="field" value={task.startDate ?? ''} onChange={(e) => updateTask({ id: task.id, startDate: e.currentTarget.value || null })} />
            {task.endDate && !task.milestone && <span class="mini">ends {short(task.endDate)}</span>}
          </div>

          {!task.milestone && (
            <>
              <label for="f-estimate">Estimate</label>
              <input
                id="f-estimate"
                class="field"
                placeholder="2h, 3d, 1.5d"
                aria-invalid={estimateError}
                style={estimateError ? { borderColor: 'var(--red)' } : undefined}
                value={estimate}
                onInput={(e) => setEstimate(e.currentTarget.value)}
                onBlur={saveEstimate}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
              />
            </>
          )}

          <label for="f-deadline">Deadline</label>
          <div class="inline">
            <input id="f-deadline" type="date" class="field" value={task.deadline ?? ''} onChange={(e) => updateTask({ id: task.id, deadline: e.currentTarget.value || null })} />
            <button
              class={`chip tone-4${task.deadlineFlagged ? ' on' : ''}`}
              aria-pressed={task.deadlineFlagged}
              title="Important: shows on Today, with reminders the day before and on the morning"
              onClick={() => updateTask({ id: task.id, deadlineFlagged: !task.deadlineFlagged })}
            >
              ⭐ Important
            </button>
          </div>

          {!task.parentId && (
            <>
              <span class="muted" style={{ fontSize: '13px', fontWeight: 500 }}>
                Kind
              </span>
              <label class="toggle">
                <input type="checkbox" checked={task.milestone} onChange={(e) => updateTask({ id: task.id, milestone: e.currentTarget.checked })} />
                Milestone (no duration, a diamond on the Timeline)
              </label>
            </>
          )}
        </div>

        {!task.parentId && (
          <>
            <h3>Waits for</h3>
            <div class="chips">
              {preds.map((p) => (
                <button key={p.id} class="chip remove" title="Remove this link" onClick={() => attempt(() => api.removeDependency(p.id, task.id))}>
                  {p.key} {p.title} ✕
                </button>
              ))}
              <select
                class="field"
                style={{ width: 'auto', minHeight: '28px', fontSize: '12px' }}
                value=""
                aria-label="Add a task this one waits for"
                onChange={(e) => e.currentTarget.value && addDependency(e.currentTarget.value, task.id)}
              >
                <option value="">+ Add…</option>
                {linkable.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.key} {t.title}
                  </option>
                ))}
              </select>
            </div>
            {succs.length > 0 && (
              <div class="mini">
                Then: {succs.map((s) => `${s.key} ${s.title}`).join(', ')}
              </div>
            )}
          </>
        )}

        <h3>Labels</h3>
        <div class="chips">
          {spaceLabels.map((l) => (
            <button key={l.id} class={`chip tone-${LABEL_TONES[l.color] ?? 8}${task.labelIds.includes(l.id) ? ' on' : ''}`} aria-pressed={task.labelIds.includes(l.id)} onClick={() => toggleLabel(l.id)}>
              {l.name}
            </button>
          ))}
          <input
            class="field"
            style={{ width: '120px', minHeight: '28px', fontSize: '12px' }}
            placeholder="+ New label"
            value={newLabel}
            onInput={(e) => setNewLabel(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Enter' && addLabel()}
          />
        </div>

        {!task.parentId && (
          <>
            <h3>Subtasks</h3>
            {subs.map((s) => (
              <div key={s.id} class="inline">
                <Check small done={s.status === 'done'} label={s.title} onToggle={() => setDone(s.id, s.status !== 'done')} />
                <button class="name" style={{ border: 0, background: 'transparent', textAlign: 'left', textDecoration: s.status === 'done' ? 'line-through' : 'none', color: s.status === 'done' ? 'var(--faint)' : 'var(--ink)' }} onClick={() => (selectedId.value = s.id)}>
                  {s.title}
                </button>
              </div>
            ))}
            <input
              class="field"
              placeholder="+ Add a subtask, then Enter"
              value={newSub}
              onInput={(e) => setNewSub(e.currentTarget.value)}
              onKeyDown={async (e) => {
                if (e.key !== 'Enter' || !newSub.trim()) return;
                await createTask({ title: newSub, parentId: task.id });
                setNewSub('');
              }}
            />
          </>
        )}
        {task.parentId && (
          <button class="chip" onClick={() => (selectedId.value = task.parentId)}>
            ← Back to {taskById.value.get(task.parentId)?.title}
          </button>
        )}

        <h3>Notes</h3>
        <textarea class="field" aria-label="Notes" placeholder="Markdown welcome" value={notes} onInput={(e) => setNotes(e.currentTarget.value)} onBlur={saveNotes} />

        <button class="chip" style={{ alignSelf: 'flex-start' }} aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>
          {showHistory ? 'Hide history' : 'Show history'}
        </button>
        {showHistory && (
          <div class="history">
            {history
              .slice()
              .reverse()
              .map((h, i) => (
                <div key={i}>
                  {new Date(h.at).toLocaleString()} · {h.field}
                  {h.old_value || h.new_value ? `: ${h.old_value || '—'} → ${h.new_value || '—'}` : ''}
                  {h.actor ? ` · ${h.actor}` : ''}
                </div>
              ))}
          </div>
        )}
      </div>
      <div class="panel-foot">
        <button
          class="pill plain danger"
          onClick={async () => {
            selectedId.value = null;
            await attempt(() => api.archiveTask(task.id));
          }}
        >
          Archive
        </button>
      </div>
    </>
  );
}
