import type { ComponentChildren } from 'preact';
import { overview, projectById, projectId, screen, spaceById, spaceId } from '../state';
import type { Screen } from '../state';
import { dialog } from './Dialogs';

const TABS: { id: Screen; label: string }[] = [
  { id: 'list', label: '📋 List' },
  { id: 'board', label: '🗂️ Board' },
  { id: 'timeline', label: '📊 Timeline' },
];

/// The title of what the Timeline, List and Board show, with the tabs between them.
export function ScopeHeader({ children }: { children?: ComponentChildren }) {
  const project = projectId.value ? projectById.value.get(projectId.value) : null;
  const space = project ? spaceById.value.get(project.spaceId) : spaceId.value ? spaceById.value.get(spaceId.value) : null;
  const eyebrow = project ? [space ? `${space.emoji} ${space.name}` : '', project.goal ? `🎯 ${project.goal}` : ''].filter(Boolean).join(' · ') : space ? 'Every Project in this Space' : 'Every Space';
  const title = project ? `${project.emoji} ${project.name}` : space ? `${space.emoji} ${space.name}` : 'All work';
  return (
    <div class="page-head">
      <div>
        <div class="eyebrow">{eyebrow}</div>
        <h1 class="title">
          {title}
          {project && (
            <button class="icon-btn" style={{ display: 'inline-grid', marginLeft: '6px', verticalAlign: 'middle' }} aria-label="Edit Project and phases" title="Edit Project and phases" onClick={() => (dialog.value = { kind: 'project', spaceId: project.spaceId, project })}>
              ✎
            </button>
          )}
        </h1>
      </div>
      <div class="tools">
        <div class="tabs" role="tablist">
          {TABS.map((tab) => (
            <button key={tab.id} role="tab" aria-selected={screen.value === tab.id} class={screen.value === tab.id ? 'on' : ''} onClick={() => (screen.value = tab.id)}>
              {tab.label}
            </button>
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}

/// Shown when there's nothing to plan in yet.
export function NoProjects() {
  const spaces = overview.value.spaces;
  return (
    <div class="card empty">
      <b>{spaces.length ? 'Add a Project' : 'Add your first Space'}</b>
      {spaces.length ? 'A Project is a body of work with phases, like “v2.0 launch”.' : 'A Space is an area of your life or a product line.'}
      <div style={{ marginTop: '14px' }}>
        <button class="pill primary" style={{ marginLeft: 0 }} onClick={() => (dialog.value = spaces.length ? { kind: 'project', spaceId: spaceId.value ?? spaces[0].id } : { kind: 'space' })}>
          {spaces.length ? 'New Project' : 'New Space'}
        </button>
      </div>
    </div>
  );
}
