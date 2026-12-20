// App state as signals, and the actions that change it. Views read signals and call actions.

import { computed, signal } from '@preact/signals';
import { api } from './api';
import { formatEstimate, short, todayIso } from './dates';
import type { Change, Label, Moved, NewTask, Overview, Task, TaskPatch, TodayView } from './types';

export type Screen = 'today' | 'timeline' | 'list' | 'board';
export type ThemeChoice = 'system' | 'light' | 'dark';

export const overview = signal<Overview>({ spaces: [], projects: [], phases: [] });
export const tasks = signal<Task[]>([]);
export const todayView = signal<TodayView | null>(null);
export const labels = signal<Record<string, Label[]>>({});
export const today = signal(todayIso());

export const screen = signal<Screen>('today');
/// The Project the Timeline, List and Board show. None: the Space below, or everything.
export const projectId = signal<string | null>(null);
/// A Space picked in the sidebar without a Project: Timeline, List and Board show the whole Space.
export const spaceId = signal<string | null>(null);
export const selectedId = signal<string | null>(null);
export const commandOpen = signal(false);
export const error = signal<string | null>(null);

export interface Banner {
  title: string;
  detail: string;
  warning: string | null;
  /// Tasks the scheduler just moved, ringed on the Timeline.
  moved: string[];
  undo: (() => Promise<void>) | null;
}
export const banner = signal<Banner | null>(null);

const stored = (key: string, fallback: string) => localStorage.getItem(key) ?? fallback;
export const themeChoice = signal<ThemeChoice>(stored('planner.theme', 'system') as ThemeChoice);
export const compact = signal(stored('planner.compact', '0') === '1');
export const collapsedPhases = signal<Record<string, boolean>>({});
export const openSubtasks = signal<Record<string, boolean>>({});

export function setTheme(choice: ThemeChoice) {
  themeChoice.value = choice;
  localStorage.setItem('planner.theme', choice);
}

export function setCompact(value: boolean) {
  compact.value = value;
  localStorage.setItem('planner.compact', value ? '1' : '0');
}

export const taskById = computed(() => new Map(tasks.value.map((t) => [t.id, t])));
export const spaceById = computed(() => new Map(overview.value.spaces.map((s) => [s.id, s])));
export const projectById = computed(() => new Map(overview.value.projects.map((p) => [p.id, p])));
export const phaseById = computed(() => new Map(overview.value.phases.map((p) => [p.id, p])));
export const subtasksOf = computed(() => {
  const map = new Map<string, Task[]>();
  for (const t of tasks.value) {
    if (!t.parentId) continue;
    const list = map.get(t.parentId) ?? [];
    list.push(t);
    map.set(t.parentId, list);
  }
  return map;
});

/// The tasks the Timeline, List and Board show: the picked Project's, else the picked Space's, else all.
export const scopeTasks = computed(() => {
  const p = projectId.value;
  const s = spaceId.value;
  return tasks.value.filter((t) => (p ? t.projectId === p : s ? t.spaceId === s : true));
});

export const scopePhases = computed(() =>
  overview.value.phases.filter((ph) => {
    if (projectId.value) return ph.projectId === projectId.value;
    const project = projectById.value.get(ph.projectId);
    return spaceId.value ? project?.spaceId === spaceId.value : true;
  }),
);

/// A tone (0–7) for coloring: phases by their place in the Project, Spaces by their color.
export function phaseTone(phaseId: string | null): number {
  if (!phaseId) return 8;
  const phase = phaseById.value.get(phaseId);
  if (!phase) return 8;
  const siblings = overview.value.phases.filter((p) => p.projectId === phase.projectId);
  return siblings.findIndex((p) => p.id === phaseId) % 8;
}

const SPACE_TONES: Record<string, number> = { indigo: 0, pink: 1, blue: 2, green: 3, orange: 4, teal: 5, purple: 6, red: 7 };
export function spaceTone(id: string): number {
  return SPACE_TONES[spaceById.value.get(id)?.color ?? ''] ?? 2;
}

export function taskEmoji(task: Task): string {
  const phase = task.phaseId ? phaseById.value.get(task.phaseId) : null;
  if (phase?.emoji) return phase.emoji;
  const project = task.projectId ? projectById.value.get(task.projectId) : null;
  if (project?.emoji) return project.emoji;
  return spaceById.value.get(task.spaceId)?.emoji || '✅';
}

/// "🚀 Nimbus · v2.0 launch · Design"
export function taskPlace(task: Task): string {
  const space = spaceById.value.get(task.spaceId);
  const project = task.projectId ? projectById.value.get(task.projectId) : null;
  const phase = task.phaseId ? phaseById.value.get(task.phaseId) : null;
  return [space ? `${space.emoji} ${space.name}`.trim() : '', project?.name, phase?.name].filter(Boolean).join(' · ');
}

let loading: Promise<void> | null = null;
export async function reload() {
  if (loading) return loading;
  loading = (async () => {
    try {
      today.value = todayIso();
      const [o, t, v] = await Promise.all([api.overview(), api.tasks(), api.today(today.value)]);
      overview.value = o;
      tasks.value = t;
      todayView.value = v;
      if (projectId.value && !o.projects.some((p) => p.id === projectId.value)) projectId.value = null;
      if (spaceId.value && !o.spaces.some((s) => s.id === spaceId.value)) spaceId.value = null;
      if (!projectId.value && !spaceId.value && o.projects.length) projectId.value = o.projects[0].id;
    } catch (e) {
      error.value = String(e);
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export async function loadLabels(space: string) {
  const list = await api.labels(space);
  labels.value = { ...labels.value, [space]: list };
}

/// Runs a call, shows a failure, and reloads either way.
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    return undefined;
  } finally {
    await reload();
  }
}

function describeChange(before: Task | undefined, change: Change): string {
  const t = change.task;
  if (before && before.estimateMinutes !== t.estimateMinutes && t.estimateMinutes)
    return `${t.title} now takes ${formatEstimate(t.estimateMinutes)}.`;
  if (before && before.startDate !== t.startDate && t.startDate) return `${t.title} now starts ${short(t.startDate)}.`;
  return `${t.title} changed.`;
}

/// Shows what an edit pushed, with Undo that puts the edit and the pushes back.
function announce(change: Change, before: Task | undefined, undoPatch: TaskPatch | null) {
  if (!change.moved.length && !change.newlyLate.length) return;
  const moved = change.moved;
  const late = change.newlyLate.map((id) => taskById.value.get(id)).filter(Boolean) as Task[];
  const warning = late.length
    ? late
        .map((t) => `⭐ ${t.title} now lands ${short(t.endDate ?? t.startDate ?? '')}, past its ${short(t.deadline ?? '')} deadline.`)
        .join(' ')
    : null;
  banner.value = {
    title: describeChange(before, change),
    detail: moved.length === 1 ? `${moved[0].title} moved to ${short(moved[0].to)}.` : `${moved.length} tasks moved later.`,
    warning,
    moved: moved.map((m) => m.id),
    undo: undoPatch
      ? async () => {
          banner.value = null;
          await attempt(async () => {
            await api.updateTask(undoPatch);
            await api.setStarts(moved.map((m: Moved) => ({ id: m.id, startDate: m.from })));
          });
        }
      : null,
  };
}

/// The fields of `task` that `patch` changes, as they are now: the patch that undoes it.
function inverse(task: Task, patch: TaskPatch): TaskPatch {
  const undo: TaskPatch = { id: task.id };
  for (const key of Object.keys(patch) as (keyof TaskPatch)[]) {
    if (key === 'id') continue;
    (undo as unknown as Record<string, unknown>)[key] = (task as unknown as Record<string, unknown>)[key];
  }
  return undo;
}

export async function updateTask(patch: TaskPatch) {
  const before = taskById.value.get(patch.id);
  const change = await attempt(() => api.updateTask(patch));
  if (change) announce(change, before, before ? inverse(before, patch) : null);
  return change;
}

export async function setDone(id: string, done: boolean) {
  await attempt(() => api.setDone(id, done));
}

export async function createTask(task: NewTask) {
  const change = await attempt(() => api.createTask(task));
  if (change) announce(change, undefined, null);
  return change;
}

export async function addDependency(before: string, after: string) {
  const change = await attempt(() => api.addDependency(before, after));
  if (change) {
    const undo = async () => {
      banner.value = null;
      await attempt(async () => {
        await api.removeDependency(before, after);
        await api.setStarts(change.moved.map((m) => ({ id: m.id, startDate: m.from })));
      });
    };
    if (change.moved.length || change.newlyLate.length) {
      announce(change, undefined, null);
      if (banner.value) banner.value = { ...banner.value, title: `${change.task.title} now waits for ${taskById.value.get(before)?.title}.`, undo };
    }
  }
}

/// The task the Timeline, List and Board add to: the picked Project, else the picked Space.
export function newTaskDefaults(): NewTask {
  return {
    title: '',
    projectId: projectId.value,
    spaceId: projectId.value ? projectById.value.get(projectId.value)?.spaceId : spaceId.value,
  };
}
