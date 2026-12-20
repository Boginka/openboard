// Tasks grouped by phase for the Timeline and List: each Project's phases in order, then its
// tasks without a phase, then tasks outside any Project.

import { overview, phaseTone, projectById, projectId, scopeTasks, spaceId } from './state';
import type { Task } from './types';

export interface Group {
  id: string;
  label: string;
  emoji: string;
  tone: number;
  projectId: string | null;
  phaseId: string | null;
  tasks: Task[];
}

export function groups(): Group[] {
  const all = scopeTasks.value.filter((t) => !t.parentId);
  const { projects, phases } = overview.value;
  const inScope = projectId.value
    ? projects.filter((p) => p.id === projectId.value)
    : projects.filter((p) => (spaceId.value ? p.spaceId === spaceId.value : true));
  const many = inScope.length > 1;
  const order = (a: Task, b: Task) => (a.startDate ?? '9999').localeCompare(b.startDate ?? '9999') || a.sortOrder - b.sortOrder;
  const result: Group[] = [];
  for (const project of inScope) {
    const prefix = many ? `${project.emoji} ${project.name} · ` : '';
    for (const phase of phases.filter((ph) => ph.projectId === project.id)) {
      result.push({
        id: phase.id,
        label: `${prefix}${phase.name}`,
        emoji: phase.emoji,
        tone: phaseTone(phase.id),
        projectId: project.id,
        phaseId: phase.id,
        tasks: all.filter((t) => t.phaseId === phase.id).sort(order),
      });
    }
    const loose = all.filter((t) => t.projectId === project.id && !t.phaseId).sort(order);
    if (loose.length || !phases.some((ph) => ph.projectId === project.id))
      result.push({ id: `loose-${project.id}`, label: many ? `${project.emoji} ${project.name}` : 'No phase', emoji: many ? '' : '📌', tone: 8, projectId: project.id, phaseId: null, tasks: loose });
  }
  if (!projectId.value) {
    const outside = all.filter((t) => !t.projectId || !projectById.value.has(t.projectId)).sort(order);
    if (outside.length) result.push({ id: 'outside', label: 'Not in a Project', emoji: '📥', tone: 8, projectId: null, phaseId: null, tasks: outside });
  }
  return result;
}
