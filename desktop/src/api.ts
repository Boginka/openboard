// One way to call the core: through Tauri in the app, over HTTP to the dev server in a browser.

import type { Change, HistoryEntry, Label, NewTask, Overview, QuickAdd, Task, TaskPatch, TodayView } from './types';

export const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (inTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>('api', { cmd, args });
  }
  const response = await fetch('/api', { method: 'POST', body: JSON.stringify({ cmd, args }) });
  const body = await response.json();
  if ('error' in body) throw new Error(body.error);
  return body.ok as T;
}

export const api = {
  overview: () => call<Overview>('overview'),
  tasks: () => call<Task[]>('tasks'),
  today: (date: string) => call<TodayView>('today', { date }),
  labels: (spaceId: string) => call<Label[]>('labels', { spaceId }),
  history: (id: string) => call<HistoryEntry[]>('history', { id }),
  search: (query: string) => call<string[]>('search', { query }),
  parseQuickAdd: (text: string, date: string) => call<QuickAdd>('parseQuickAdd', { text, date }),

  createSpace: (name: string, emoji: string) => call('createSpace', { name, emoji }),
  updateSpace: (id: string, name: string, emoji: string) => call('updateSpace', { id, name, emoji }),
  archiveSpace: (id: string) => call('archiveSpace', { id }),
  createProject: (spaceId: string, name: string, emoji: string, goal: string, withPhases: boolean) =>
    call<{ id: string }>('createProject', { spaceId, name, emoji, goal, withPhases }),
  updateProject: (project: unknown) => call('updateProject', { project }),
  deleteProject: (id: string) => call('deleteProject', { id }),
  createPhase: (projectId: string, name: string, emoji: string) => call('createPhase', { projectId, name, emoji }),
  updatePhase: (id: string, name: string, emoji: string) => call('updatePhase', { id, name, emoji }),
  movePhase: (id: string, index: number) => call('movePhase', { id, index }),
  deletePhase: (id: string) => call('deletePhase', { id }),

  createTask: (task: NewTask) => call<Change>('createTask', { task }),
  updateTask: (patch: TaskPatch) => call<Change>('updateTask', { patch }),
  setDone: (id: string, done: boolean) => call<Change>('setDone', { id, done }),
  archiveTask: (id: string) => call('archiveTask', { id }),
  restoreTask: (id: string) => call('restoreTask', { id }),
  addDependency: (before: string, after: string) => call<Change>('addDependency', { before, after }),
  removeDependency: (before: string, after: string) => call('removeDependency', { before, after }),
  setStarts: (starts: { id: string; startDate: string | null }[]) => call('setStarts', { starts }),
  setLabels: (id: string, labelIds: string[]) => call('setLabels', { id, labelIds }),
  createLabel: (spaceId: string, name: string, color: string) => call<Label>('createLabel', { spaceId, name, color }),
};

export async function backupNow(): Promise<string | null> {
  if (!inTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('backup_now');
}

/// Runs `handler` when the core's data changed elsewhere, or quick add was asked for from the tray or hotkey.
export async function listen(event: 'data-changed' | 'quick-add', handler: () => void) {
  if (!inTauri) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen(event, handler);
}
