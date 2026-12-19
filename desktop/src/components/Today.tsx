import { dayNum, dow, formatEstimate, greeting, long, relative, short } from '../dates';
import { selectedId, setDone, spaceTone, taskById, taskEmoji, taskPlace, today, todayView } from '../state';
import type { Deadline, Task } from '../types';
import { Check } from './common';

function hours(minutes: number): string {
  if (!minutes) return '';
  const h = Math.round((minutes / 60) * 2) / 2;
  return ` · about ${h}h of work`;
}

function TaskRow({ task, overdue }: { task: Task; overdue?: boolean }) {
  const done = task.status === 'done';
  const est = formatEstimate(task.estimateMinutes);
  let right = '';
  if (overdue) right = task.deadline ? relative(task.deadline, today.value) : task.endDate ? `Planned to end ${short(task.endDate)}` : '';
  else if (task.estimateMinutes && task.estimateMinutes >= 480) right = `${est} est.`;
  else if (task.deadline === today.value) right = '⭐ Due today';
  const meta = [taskPlace(task), task.estimateMinutes && task.estimateMinutes < 480 ? est : ''].filter(Boolean).join(' · ');
  return (
    <div class={`card task-card${done ? ' done' : ''}`}>
      <Check done={done} label={task.title} onToggle={() => setDone(task.id, !done)} />
      {!overdue && (
        <div class={`emoji-tile tone-${spaceTone(task.spaceId)}`} aria-hidden="true">
          {taskEmoji(task)}
        </div>
      )}
      <div class="body" role="button" tabIndex={0} onClick={() => (selectedId.value = task.id)} onKeyDown={(e) => e.key === 'Enter' && (selectedId.value = task.id)}>
        <div class="t">{task.title}</div>
        <div class="m">{meta}</div>
      </div>
      <div class={`r${overdue ? ' red' : ''}`}>{right}</div>
    </div>
  );
}

function DeadlineRow({ d }: { d: Deadline }) {
  const task = taskById.value.get(d.taskId);
  const place = task ? taskPlace(task).split(' · ')[0] : '';
  let note = `${place} · on track`;
  let cls = '';
  if (d.done) {
    note = `${place} · done`;
    cls = ' done';
  } else if (d.late) {
    note = `Now lands ${short(d.plannedEnd ?? d.date)} · past its deadline`;
    cls = ' late';
  } else if (!d.plannedEnd) note = `${place} · ${relative(d.date, today.value)}`;
  return (
    <div class={`deadline${d.late && !d.done ? ' late' : ''}`} role="button" tabIndex={0} onClick={() => (selectedId.value = d.taskId)} onKeyDown={(e) => e.key === 'Enter' && (selectedId.value = d.taskId)}>
      <div class="date">
        <div>{dow(d.date)}</div>
        <div>{dayNum(d.date)}</div>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>⭐ {d.title}</div>
        <div class={`note${cls}`}>{note}</div>
      </div>
    </div>
  );
}

export function Today() {
  const view = todayView.value;
  if (!view) return null;
  const byId = taskById.value;
  const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter(Boolean) as Task[];
  const overdue = pick(view.overdue);
  const todays = pick([...view.today, ...view.doneToday]);
  const open = view.overdue.length + view.today.length;
  return (
    <div class="today">
      <div>
        <div class="eyebrow">{long(view.date)}</div>
        <h1 class="title">{greeting()}</h1>
        <div class="muted" style={{ fontSize: '15px', marginTop: '6px' }}>
          {open === 0 ? 'Nothing left for today.' : `${open} ${open === 1 ? 'task' : 'tasks'} today${hours(view.minutesToday)}`}
        </div>
      </div>

      <div class="today-cols">
        <section class="today-list" aria-label="Today's tasks">
          {overdue.length > 0 && <h2 class="section-label red">Overdue</h2>}
          {overdue.map((t) => (
            <TaskRow key={t.id} task={t} overdue />
          ))}
          <h2 class="section-label" style={{ marginTop: overdue.length ? '16px' : 0 }}>
            Today
          </h2>
          {todays.map((t) => (
            <TaskRow key={t.id} task={t} />
          ))}
          {todays.length === 0 && (
            <div class="card empty">
              <b>A clear day</b>
              Tasks show here on the days they're planned, and on their deadline.
            </div>
          )}
        </section>

        <section class="card deadlines" aria-label="Important deadlines">
          <h2>Important deadlines</h2>
          {view.deadlines.map((d) => (
            <DeadlineRow key={d.taskId} d={d} />
          ))}
          {view.deadlines.length === 0 && <div class="muted" style={{ padding: '8px 0' }}>None in the next two weeks. Star a deadline ⭐ to see it here.</div>}
          <div class="muted" style={{ fontSize: '12px', marginTop: '8px' }}>
            Reminders go out the day before and on the morning.
          </div>
        </section>
      </div>

      <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} aria-label="This week">
        <h2 class="section-label">This week</h2>
        <div class="week">
          {view.week.map((day) => (
            <div key={day.date} class={`card week-day${day.date === view.date ? ' now' : ''}`}>
              <div class="head">
                <span>{dow(day.date)}</span>
                <span>{dayNum(day.date)}</span>
              </div>
              {day.deadlineIds.map((id) => {
                const t = byId.get(id);
                return t ? (
                  <button key={'d' + id} class="week-item tone-4" onClick={() => (selectedId.value = id)}>
                    ⭐ {t.title}
                  </button>
                ) : null;
              })}
              {day.taskIds.slice(0, 4).map((id) => {
                const t = byId.get(id);
                return t ? (
                  <button key={id} class={`week-item tone-${spaceTone(t.spaceId)}`} onClick={() => (selectedId.value = id)}>
                    {taskEmoji(t)} {t.title}
                  </button>
                ) : null;
              })}
              {day.taskIds.length > 4 && <div class="mini">+{day.taskIds.length - 4} more</div>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
