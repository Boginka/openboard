import { useEffect, useRef, useState } from 'preact/hooks';
import { addDays, dayNum, daysBetween, DAY_MINUTES, formatEstimate, isWeekend, monthShort, short, toDate, workingDaysBetween } from '../dates';
import { groups } from '../groups';
import { addDependency, banner, overview, selectedId, today, updateTask } from '../state';
import type { Task } from '../types';
import { NoProjects, ScopeHeader } from './ScopeHeader';

const W = 26; // px per calendar day
const LABEL = 240;
const ROW = 40;
const HEAD_ROW = 36;

type Drag =
  | { mode: 'move' | 'resize'; task: Task; x0: number; days: number }
  | { mode: 'link'; task: Task; x0: number; y0: number; x: number; y: number; target: string | null };

/// The Gantt: tasks by phase, bars sized by estimate, arrows for "waits for", milestones as diamonds.
export function Timeline() {
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);

  const list = groups();
  const tasks = list.flatMap((g) => g.tasks);
  const movedIds = new Set(banner.value?.moved ?? []);

  // The date range: two weeks around today, widened to every bar and deadline, from a Monday.
  const dates = [today.value, addDays(today.value, 28)];
  for (const t of tasks) for (const d of [t.startDate, t.endDate, t.deadline]) if (d) dates.push(d);
  dates.sort();
  let first = addDays(dates[0], -7);
  first = addDays(first, -((toDate(first).getDay() + 6) % 7));
  const last = addDays(dates[dates.length - 1], 16);
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  const x = (d: string) => daysBetween(first, d) * W;

  // Scroll so today is near the left once, when the Timeline opens.
  useEffect(() => {
    if (scrolled.current || !scrollRef.current) return;
    scrollRef.current.scrollLeft = Math.max(0, x(today.value) - 3 * W);
    scrolled.current = true;
  });

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (d.mode === 'link') {
        const box = gridRef.current?.getBoundingClientRect();
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-task]') as HTMLElement | null;
        const target = el && el.dataset.task !== d.task.id ? el.dataset.task ?? null : null;
        setDrag({ ...d, x: e.clientX - (box?.left ?? 0) - LABEL, y: e.clientY - (box?.top ?? 0), target });
      } else {
        setDrag({ ...d, days: Math.round((e.clientX - d.x0) / W) });
      }
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (d.mode === 'link') {
        if (d.target) addDependency(d.task.id, d.target);
        return;
      }
      if (d.days === 0) {
        selectedId.value = d.task.id;
        return;
      }
      const t = d.task;
      if (d.mode === 'move' && t.startDate) {
        let start = addDays(t.startDate, d.days);
        // Dropped on a weekend: the Monday after when moving later, the Friday before when earlier.
        while (isWeekend(start)) start = addDays(start, d.days > 0 ? 1 : -1);
        updateTask({ id: t.id, startDate: start });
      } else if (d.mode === 'resize' && t.startDate && t.endDate) {
        const end = addDays(t.endDate, d.days);
        const workdays = Math.max(1, end < t.startDate ? 1 : workingDaysBetween(t.startDate, end));
        updateTask({ id: t.id, estimateMinutes: workdays * DAY_MINUTES });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [drag !== null]);

  if (!overview.value.projects.length && !tasks.length) {
    return (
      <>
        <ScopeHeader />
        <NoProjects />
      </>
    );
  }

  // Rows and the y of each task's middle, for the arrows.
  const yOf = new Map<string, number>();
  let y = 0;
  for (const g of list) {
    y += HEAD_ROW;
    for (const t of g.tasks) {
      yOf.set(t.id, y + ROW / 2);
      y += ROW;
    }
  }
  const height = y;
  const chartW = days.length * W;
  const shift = (t: Task) => (drag && drag.mode === 'move' && drag.task.id === t.id ? drag.days * W : 0);
  const grow = (t: Task) => (drag && drag.mode === 'resize' && drag.task.id === t.id ? drag.days * W : 0);

  const arrows: string[] = [];
  for (const t of tasks) {
    for (const p of t.predecessors) {
      const pred = tasks.find((o) => o.id === p);
      if (!pred?.startDate || !t.startDate || !yOf.has(p) || !yOf.has(t.id)) continue;
      const x1 = pred.milestone ? x(pred.startDate) + W / 2 + 10 + shift(pred) : x(pred.endDate ?? pred.startDate) + W - 2 + shift(pred) + grow(pred);
      const x2 = (t.milestone ? x(t.startDate) + W / 2 - 10 : x(t.startDate) + 2) + shift(t);
      const y1 = yOf.get(p)!;
      const y2 = yOf.get(t.id)!;
      const ym = y2 - ROW / 2;
      arrows.push(`M${x1} ${y1} H${x1 + 6} V${ym} H${Math.min(x2 - 8, x1 + 6)} V${y2} H${x2}`);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <ScopeHeader />
      <div class="card timeline" ref={scrollRef}>
        <div class="tl-grid" ref={gridRef} style={{ width: `${LABEL + chartW}px` }}>
          <div class="tl-head">
            <div class="tl-label">TASK · ESTIMATE</div>
            {days.map((d, i) => (
              <div key={d} class={`tl-day${isWeekend(d) ? ' weekend' : ''}${d === today.value ? ' now' : ''}`} style={{ width: `${W}px` }}>
                <div class="mon">{dayNum(d) === 1 || i === 0 ? monthShort(d) : ''}</div>
                <div>{dayNum(d)}</div>
              </div>
            ))}
          </div>

          <svg class="tl-svg" width={chartW} height={height} style={{ left: `${LABEL}px`, top: '52px' }} aria-hidden="true">
            {days.map((d) => (isWeekend(d) ? <rect key={d} x={x(d)} y={0} width={W} height={height} fill="var(--weekend)" /> : null))}
          </svg>

          {list.map((g) => (
            <div key={g.id}>
              <div class="tl-row phase">
                <div class="tl-label">
                  {g.emoji} {g.label}
                </div>
                <div class="tl-lane" />
              </div>
              {g.tasks.map((t) => (
                <TaskRow key={t.id} task={t} tone={g.tone} x={x} shift={shift(t)} grow={grow(t)} moved={movedIds.has(t.id)} drag={drag} setDrag={setDrag} first={first} />
              ))}
            </div>
          ))}

          <svg class="tl-svg" width={chartW} height={height} style={{ left: `${LABEL}px`, top: '52px' }} aria-hidden="true">
            <defs>
              <marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0L8 4L0 8z" fill="var(--arrow)" />
              </marker>
            </defs>
            <line x1={x(today.value) + W / 2} y1={0} x2={x(today.value) + W / 2} y2={height} stroke="var(--accent)" stroke-width="2" stroke-dasharray="4 4" />
            {arrows.map((d, i) => (
              <path key={i} d={d} fill="none" stroke="var(--arrow)" stroke-width="1.5" marker-end="url(#ah)" />
            ))}
          </svg>

          {drag?.mode === 'link' && (
            <svg class="tl-svg" width={chartW} height={height + 52} style={{ left: `${LABEL}px`, top: 0 }} aria-hidden="true">
              <path d={`M${drag.x0} ${drag.y0} L${drag.x} ${drag.y}`} stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4" fill="none" />
            </svg>
          )}
        </div>
      </div>
      <div class="legend">
        <span>Bars are sized from estimates (working days). Drag a bar to move it, its end to change the estimate.</span>
        <span>Drag the dot after a bar onto another task: that task then waits for it, and anything late moves later by itself.</span>
        <span class="accent">Dashed line: today</span>
      </div>
    </div>
  );
}

function TaskRow(props: {
  task: Task;
  tone: number;
  x: (d: string) => number;
  shift: number;
  grow: number;
  moved: boolean;
  drag: Drag | null;
  setDrag: (d: Drag) => void;
  first: string;
}) {
  const { task: t, tone, x, shift, grow, moved, drag, setDrag, first } = props;
  const done = t.status === 'done';
  const target = drag?.mode === 'link' && drag.target === t.id;
  const est = t.milestone ? 'milestone' : formatEstimate(t.estimateMinutes);
  const startDrag = (mode: 'move' | 'resize') => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag({ mode, task: t, x0: e.clientX, days: 0 });
  };
  const startLink = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const grid = (e.currentTarget as HTMLElement).closest('.tl-grid')!.getBoundingClientRect();
    const x0 = e.clientX - grid.left - LABEL;
    const y0 = e.clientY - grid.top;
    setDrag({ mode: 'link', task: t, x0, y0, x: x0, y: y0, target: null });
  };
  // Click an empty lane to plan an unscheduled task on that day.
  const planHere = (e: MouseEvent) => {
    if (t.startDate) return;
    const lane = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const day = addDays(first, Math.floor((e.clientX - lane.left) / W));
    updateTask({ id: t.id, startDate: day });
  };
  const late = t.late && !done;
  return (
    <div class={`tl-row${done ? ' done' : ''}${target ? ' selected' : ''}`} data-task={t.id}>
      <div class="tl-label">
        <button class="name" onClick={() => (selectedId.value = t.id)} title={t.title}>
          {done ? '✓ ' : ''}
          {t.title}
        </button>
        <span class="est">{est}</span>
      </div>
      <div class={`tl-lane tone-${tone}`} onClick={planHere} title={t.startDate ? undefined : 'Not planned yet: click a day to start it then'}>
        {t.deadline && !t.milestone && <div class="deadline-tick" style={{ left: `${x(t.deadline) + W - 2}px` }} title={`Deadline ${short(t.deadline)}`} />}
        {t.startDate && !t.milestone && (
          <div
            class={`bar${done ? ' done' : ''}${late ? ' late' : moved ? ' moved' : ''}${shift || grow ? ' dragging' : ''}`}
            style={{ left: `${x(t.startDate) + 2 + shift}px`, width: `${Math.max(W - 4, x(t.endDate ?? t.startDate) - x(t.startDate) + W - 4 + grow)}px` }}
            onPointerDown={startDrag('move') as never}
            role="button"
            aria-label={`${t.title}, ${short(t.startDate)} to ${short(t.endDate ?? t.startDate)}`}
            title={`${short(t.startDate)} → ${short(t.endDate ?? t.startDate)}${late ? ` · past its ${short(t.deadline!)} deadline` : ''}`}
          >
            {done ? 'Done' : est}
            {!done && <div class="resize" onPointerDown={startDrag('resize') as never} />}
            {!done && <div class={`link-dot${drag?.mode === 'link' && drag.task.id === t.id ? ' active' : ''}`} onPointerDown={startLink as never} title="Drag onto a task that waits for this one" />}
          </div>
        )}
        {t.startDate && t.milestone && (
          <>
            <div
              class={`diamond${late ? ' late' : ''}`}
              style={{ left: `${x(t.startDate) + W / 2 - 9 + shift}px` }}
              onPointerDown={startDrag('move') as never}
              role="button"
              aria-label={`Milestone ${t.title}, ${short(t.startDate)}`}
            />
            <MilestoneLabel task={t} left={x(t.startDate) + shift} late={late} />
          </>
        )}
      </div>
    </div>
  );
}

function MilestoneLabel({ task, left, late }: { task: Task; left: number; late: boolean }) {
  const text = `⭐ ${task.title} · ${short(task.startDate!)}${late && task.deadline ? ` · ${lateBy(task.deadline, task.startDate!)} late` : ''}`;
  return (
    <div class={`ms-label${late ? ' late' : ''}`} style={{ left: `${left + W + 8}px` }}>
      {text}
    </div>
  );
}

/// Working days from a deadline to a later date: "2 days".
function lateBy(deadline: string, end: string): string {
  const n = Math.max(1, workingDaysBetween(addDays(deadline, 1), end));
  return n === 1 ? '1 day' : `${n} days`;
}
