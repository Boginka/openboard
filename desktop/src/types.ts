// The shapes the core sends (core/src/planner.rs), camelCase.

export type Status = 'backlog' | 'todo' | 'doing' | 'done';
export type Priority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

export interface Space {
  id: string;
  name: string;
  emoji: string;
  color: string;
  key: string;
  sortOrder: number;
}

export interface Project {
  id: string;
  spaceId: string;
  name: string;
  emoji: string;
  goal: string;
  startDate: string | null;
  targetDate: string | null;
  archived: boolean;
  sortOrder: number;
}

export interface Phase {
  id: string;
  projectId: string;
  name: string;
  emoji: string;
  sortOrder: number;
}

export interface Overview {
  spaces: Space[];
  projects: Project[];
  phases: Phase[];
}

export interface Task {
  id: string;
  key: string;
  spaceId: string;
  projectId: string | null;
  phaseId: string | null;
  parentId: string | null;
  title: string;
  notes: string;
  status: Status;
  priority: Priority;
  labelIds: string[];
  startDate: string | null;
  estimateMinutes: number | null;
  deadline: string | null;
  deadlineFlagged: boolean;
  milestone: boolean;
  endDate: string | null;
  late: boolean;
  predecessors: string[];
  successors: string[];
  sortOrder: number;
  completedAt: number | null;
  createdAt: number;
}

export interface Moved {
  id: string;
  title: string;
  from: string | null;
  to: string;
}

export interface Change {
  task: Task;
  moved: Moved[];
  newlyLate: string[];
}

export interface Deadline {
  taskId: string;
  title: string;
  date: string;
  plannedEnd: string | null;
  late: boolean;
  done: boolean;
}

export interface WeekDay {
  date: string;
  taskIds: string[];
  deadlineIds: string[];
}

export interface TodayView {
  date: string;
  overdue: string[];
  today: string[];
  doneToday: string[];
  deadlines: Deadline[];
  week: WeekDay[];
  minutesToday: number;
}

export interface Label {
  id: string;
  project_id: string;
  name: string;
  color: string;
  sort_order: number;
}

export interface HistoryEntry {
  task_id: string;
  at: number;
  field: string;
  old_value: string;
  new_value: string;
  actor: string;
}

export interface QuickAdd {
  title: string;
  spaceId: string | null;
  projectId: string | null;
  estimateMinutes: number | null;
  startDate: string | null;
  deadline: string | null;
  deadlineFlagged: boolean;
  milestone: boolean;
}

export interface TaskPatch {
  id: string;
  title?: string;
  notes?: string;
  priority?: Priority;
  status?: Status;
  projectId?: string | null;
  phaseId?: string | null;
  startDate?: string | null;
  estimateMinutes?: number | null;
  deadline?: string | null;
  deadlineFlagged?: boolean;
  milestone?: boolean;
}

export interface NewTask {
  title: string;
  spaceId?: string | null;
  projectId?: string | null;
  phaseId?: string | null;
  parentId?: string | null;
  status?: Status;
  priority?: Priority;
  startDate?: string | null;
  estimateMinutes?: number | null;
  deadline?: string | null;
  deadlineFlagged?: boolean;
  milestone?: boolean;
}
