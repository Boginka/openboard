import { overview, projectId, screen, setTheme, spaceId, themeChoice, todayView } from '../state';
import type { Screen } from '../state';
import { Icon } from './common';
import { dialog } from './Dialogs';

const NAV: { id: Screen; label: string; icon: 'today' | 'timeline' | 'list' | 'board' }[] = [
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'timeline', label: 'Timeline', icon: 'timeline' },
  { id: 'list', label: 'List', icon: 'list' },
  { id: 'board', label: 'Board', icon: 'board' },
];

export function Sidebar() {
  const view = todayView.value;
  const open = view ? view.overdue.length + view.today.length : 0;
  const { spaces, projects } = overview.value;
  const pickProject = (id: string) => {
    projectId.value = id;
    spaceId.value = null;
    if (screen.value === 'today') screen.value = 'timeline';
  };
  const pickSpace = (id: string) => {
    spaceId.value = id;
    projectId.value = null;
    if (screen.value === 'today') screen.value = 'list';
  };
  return (
    <nav class="sidebar" aria-label="Main">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">P</div>
        Planner
      </div>
      {NAV.map((item) => (
        <button key={item.id} class={`nav${screen.value === item.id ? ' on' : ''}`} aria-current={screen.value === item.id} onClick={() => (screen.value = item.id)}>
          <Icon name={item.icon} />
          {item.label}
          {item.id === 'today' && open > 0 && <span class="count">{open}</span>}
        </button>
      ))}

      <div class="side-title">
        SPACES
        <button aria-label="New Space" title="New Space" onClick={() => (dialog.value = { kind: 'space' })}>
          +
        </button>
      </div>
      {spaces.map((space) => (
        <div key={space.id}>
          <div class="space-line">
            <button
              class={`space-row${spaceId.value === space.id ? ' on' : ''}`}
              onClick={() => pickSpace(space.id)}
              onDblClick={() => (dialog.value = { kind: 'space', space })}
              title="Double-click to rename"
            >
              <span aria-hidden="true">{space.emoji || '🗂️'}</span>
              {space.name}
            </button>
            <button class="row-add" aria-label={`New Project in ${space.name}`} title="New Project" onClick={() => (dialog.value = { kind: 'project', spaceId: space.id })}>
              +
            </button>
          </div>
          {projects
            .filter((p) => p.spaceId === space.id)
            .map((project) => (
              <button
                key={project.id}
                class={`project-row${projectId.value === project.id ? ' on' : ''}`}
                onClick={() => pickProject(project.id)}
                onDblClick={() => (dialog.value = { kind: 'project', spaceId: space.id, project })}
                title="Double-click to edit"
              >
                <span aria-hidden="true">{project.emoji || '📦'}</span>
                {project.name}
              </button>
            ))}
        </div>
      ))}
      {spaces.length === 0 && <div class="muted" style={{ padding: '0 12px', fontSize: '13px' }}>Add a Space to begin, like “Product A” or “Personal”.</div>}

      <div class="appearance">
        <div class="side-title" style={{ padding: '0 8px 8px' }}>APPEARANCE</div>
        <div class="seg" role="group" aria-label="Appearance">
          {(['system', 'light', 'dark'] as const).map((choice) => (
            <button key={choice} class={themeChoice.value === choice ? 'on' : ''} aria-pressed={themeChoice.value === choice} onClick={() => setTheme(choice)}>
              {choice === 'system' ? 'Auto' : choice === 'light' ? 'Light' : 'Dark'}
            </button>
          ))}
        </div>
      </div>
    </nav>
  );
}
