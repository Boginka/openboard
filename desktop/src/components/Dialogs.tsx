import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { api } from '../api';
import { attempt, overview, projectId, spaceId } from '../state';
import type { Project, Space } from '../types';
import { Modal } from './common';

export type Dialog =
  | { kind: 'space'; space?: Space }
  | { kind: 'project'; spaceId: string; project?: Project };

export const dialog = signal<Dialog | null>(null);

const close = () => (dialog.value = null);

export function Dialogs() {
  const d = dialog.value;
  if (!d) return null;
  return d.kind === 'space' ? <SpaceForm space={d.space} /> : <ProjectForm space={d.spaceId} project={d.project} />;
}

function SpaceForm({ space }: { space?: Space }) {
  const [name, setName] = useState(space?.name ?? '');
  const [emoji, setEmoji] = useState(space?.emoji ?? '🚀');
  const save = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return;
    close();
    await attempt(async () => {
      if (space) await api.updateSpace(space.id, name, emoji);
      else {
        const created = (await api.createSpace(name, emoji)) as Space;
        spaceId.value = created.id;
        projectId.value = null;
      }
    });
  };
  const archive = async () => {
    if (!space || !confirm(`Archive ${space.name}? Its tasks are kept and can be brought back with the openboard command.`)) return;
    close();
    await attempt(() => api.archiveSpace(space.id));
  };
  return (
    <Modal onClose={close} label={space ? 'Edit Space' : 'New Space'}>
      <form class="form" onSubmit={save}>
        <h2>{space ? 'Edit Space' : 'New Space'}</h2>
        <div class="muted">An area of your life or a product line, like “Product A”, “Freelance” or “Personal”.</div>
        <div class="row">
          <input class="field emoji-in" aria-label="Emoji" value={emoji} onInput={(e) => setEmoji(e.currentTarget.value)} />
          <input class="field" aria-label="Name" placeholder="Name" autoFocus value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </div>
        <div class="actions">
          {space && (
            <button type="button" class="pill plain danger" style={{ marginRight: 'auto' }} onClick={archive}>
              Archive
            </button>
          )}
          <button type="button" class="pill plain" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="pill primary" style={{ marginLeft: 0 }}>
            {space ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ProjectForm({ space, project }: { space: string; project?: Project }) {
  const [name, setName] = useState(project?.name ?? '');
  const [emoji, setEmoji] = useState(project?.emoji ?? '📦');
  const [goal, setGoal] = useState(project?.goal ?? '');
  const [withPhases, setWithPhases] = useState(true);
  const [newPhase, setNewPhase] = useState('');
  const phases = project ? overview.value.phases.filter((p) => p.projectId === project.id) : [];
  const save = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return;
    close();
    await attempt(async () => {
      if (project) await api.updateProject({ ...project, name, emoji, goal });
      else {
        const created = await api.createProject(space, name, emoji, goal, withPhases);
        projectId.value = created.id;
        spaceId.value = null;
      }
    });
  };
  const remove = async () => {
    if (!project || !confirm(`Delete ${project.name}? Its tasks are archived, not lost.`)) return;
    close();
    await attempt(() => api.deleteProject(project.id));
  };
  return (
    <Modal onClose={close} label={project ? 'Edit Project' : 'New Project'}>
      <form class="form" onSubmit={save}>
        <h2>{project ? 'Edit Project' : 'New Project'}</h2>
        <div class="row">
          <input class="field emoji-in" aria-label="Emoji" value={emoji} onInput={(e) => setEmoji(e.currentTarget.value)} />
          <input class="field" aria-label="Name" placeholder="Name, like “v2.0 launch”" autoFocus value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </div>
        <input class="field" aria-label="Goal" placeholder="Goal (optional)" value={goal} onInput={(e) => setGoal(e.currentTarget.value)} />
        {!project && (
          <label class="toggle">
            <input type="checkbox" checked={withPhases} onChange={(e) => setWithPhases(e.currentTarget.checked)} />
            Start with phases: Discovery, Design, Build, Test, Launch
          </label>
        )}
        {project && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div class="muted" style={{ fontSize: '13px', fontWeight: 600 }}>PHASES</div>
            {phases.map((phase, index) => (
              <div class="inline" key={phase.id}>
                <input class="field emoji-in" style={{ width: '52px' }} aria-label={`${phase.name} emoji`} value={phase.emoji} onChange={(e) => attempt(() => api.updatePhase(phase.id, phase.name, e.currentTarget.value))} />
                <input class="field" aria-label="Phase name" value={phase.name} onChange={(e) => attempt(() => api.updatePhase(phase.id, e.currentTarget.value, phase.emoji))} />
                <button type="button" class="icon-btn" aria-label={`Move ${phase.name} up`} disabled={index === 0} onClick={() => attempt(() => api.movePhase(phase.id, index - 1))}>
                  ↑
                </button>
                <button type="button" class="icon-btn" aria-label={`Move ${phase.name} down`} disabled={index === phases.length - 1} onClick={() => attempt(() => api.movePhase(phase.id, index + 1))}>
                  ↓
                </button>
                <button type="button" class="icon-btn" aria-label={`Delete ${phase.name}`} onClick={() => confirm(`Delete the ${phase.name} phase? Its tasks stay in the Project.`) && attempt(() => api.deletePhase(phase.id))}>
                  ✕
                </button>
              </div>
            ))}
            <div class="inline">
              <input class="field" placeholder="Add a phase" value={newPhase} onInput={(e) => setNewPhase(e.currentTarget.value)} />
              <button
                type="button"
                class="pill plain"
                disabled={!newPhase.trim()}
                onClick={async () => {
                  await attempt(() => api.createPhase(project.id, newPhase, '🧭'));
                  setNewPhase('');
                }}
              >
                Add
              </button>
            </div>
          </div>
        )}
        <div class="actions">
          {project && (
            <button type="button" class="pill plain danger" style={{ marginRight: 'auto' }} onClick={remove}>
              Delete
            </button>
          )}
          <button type="button" class="pill plain" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="pill primary" style={{ marginLeft: 0 }}>
            {project ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
