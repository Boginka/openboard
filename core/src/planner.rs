//! The planner: the layer the desktop planner app is built on.
//!
//! It maps a product-development hierarchy onto OpenBoard's store, and adds what OpenBoard lacks:
//!
//! - **Space** is an OpenBoard project (emoji in `icon`, its key names tasks like `NIM-3`).
//! - **Project** is new (`plan_project`): a body of work inside a Space, with a goal and dates.
//! - **Phase** is an OpenBoard module, tied to one Project by `plan_phase`.
//! - **Task** is an OpenBoard task; `plan_task` adds its Project, parent (subtask), start date,
//!   estimate, the important-deadline flag and the milestone flag. Its deadline is the task's due date.
//! - **Dependency** is an OpenBoard `blocks` link: the source blocks (comes before) the target.
//!
//! Scheduling: a task's end is its start plus its estimate in working days (Monday to Friday, 8
//! hours a day). When a task ends later, each task waiting for it starts no earlier than that end,
//! down the chain. Pushes only move work later, and done tasks never move.

use std::collections::{HashMap, HashSet, VecDeque};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Deserializer, Serialize};

use crate::db;
use crate::error::CoreError;
use crate::model::{LinkKind, NewProject, Priority, Project, TaskItem, TaskStatus, required_text, validate_date};
use crate::store::{ProjectStore, record};

/// Minutes in one working day.
pub const DAY_MINUTES: i64 = 8 * 60;

/// The phases every new Project starts with.
pub const DEFAULT_PHASES: [(&str, &str); 5] =
    [("Discovery", "🔍"), ("Design", "🎨"), ("Build", "🛠️"), ("Test", "🧪"), ("Launch", "🏁")];

const SCHEDULER: &str = "auto-schedule";

pub(crate) fn create_tables(conn: &Connection) -> Result<(), CoreError> {
    conn.execute_batch(
        r"
        CREATE TABLE IF NOT EXISTS plan_project (
            id           TEXT PRIMARY KEY,
            space_id     TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
            name         TEXT NOT NULL,
            emoji        TEXT NOT NULL DEFAULT '',
            goal         TEXT NOT NULL DEFAULT '',
            start_date   TEXT,
            target_date  TEXT,
            archived     INTEGER NOT NULL DEFAULT 0,
            sort_order   INTEGER NOT NULL DEFAULT 0,
            created_at   INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS plan_phase (
            module_id        TEXT PRIMARY KEY REFERENCES module(id) ON DELETE CASCADE,
            plan_project_id  TEXT NOT NULL REFERENCES plan_project(id) ON DELETE CASCADE,
            emoji            TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS plan_task (
            task_id           TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
            plan_project_id   TEXT REFERENCES plan_project(id) ON DELETE SET NULL,
            parent_id         TEXT REFERENCES task(id) ON DELETE CASCADE,
            start_date        TEXT,
            estimate_minutes  INTEGER,
            deadline_flagged  INTEGER NOT NULL DEFAULT 0,
            is_milestone      INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS plan_task_project ON plan_task(plan_project_id);
        CREATE INDEX IF NOT EXISTS plan_task_parent ON plan_task(parent_id);
        CREATE TABLE IF NOT EXISTS plan_reminder (
            task_id    TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
            kind       TEXT NOT NULL,
            fire_date  TEXT NOT NULL,
            sent_at    INTEGER NOT NULL,
            PRIMARY KEY (task_id, kind, fire_date)
        );
        ",
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Dates: `YYYY-MM-DD` strings, days since 1970-01-01, and working-day numbers.

pub mod dates {
    use super::CoreError;

    /// Days since 1970-01-01 (a Thursday).
    pub fn parse(value: &str) -> Result<i64, CoreError> {
        super::validate_date(value)?;
        let y: i64 = value[0..4].parse().unwrap_or(1970);
        let m: i64 = value[5..7].parse().unwrap_or(1);
        let d: i64 = value[8..10].parse().unwrap_or(1);
        Ok(days_from_civil(y, m, d))
    }

    pub fn format(days: i64) -> String {
        let (y, m, d) = civil_from_days(days);
        format!("{y:04}-{m:02}-{d:02}")
    }

    /// 0 is Monday, 6 is Sunday.
    pub fn weekday(days: i64) -> i64 {
        (days + 3).rem_euclid(7)
    }

    /// The working-day number of a date; a Saturday or Sunday counts as the Monday after.
    pub fn to_working(days: i64) -> i64 {
        let week = (days + 3).div_euclid(7);
        let dow = weekday(days);
        if dow >= 5 { (week + 1) * 5 } else { week * 5 + dow }
    }

    pub fn from_working(working: i64) -> i64 {
        working.div_euclid(5) * 7 + working.rem_euclid(5) - 3
    }

    /// The date itself on a weekday, else the Monday after.
    pub fn next_working(days: i64) -> i64 {
        from_working(to_working(days))
    }

    fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
        let y = if m <= 2 { y - 1 } else { y };
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let mp = (m + 9) % 12;
        let doy = (153 * mp + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    }

    fn civil_from_days(z: i64) -> (i64, i64, i64) {
        let z = z + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let y = yoe + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        (if m <= 2 { y + 1 } else { y }, m, d)
    }
}

/// Working days a task takes: none for a milestone, else its estimate rounded up to whole days,
/// and one day when it has no estimate.
pub fn duration_days(estimate_minutes: Option<i64>, milestone: bool) -> i64 {
    if milestone {
        return 0;
    }
    match estimate_minutes {
        Some(minutes) if minutes > 0 => (minutes + DAY_MINUTES - 1) / DAY_MINUTES,
        _ => 1,
    }
}

/// The last working day of a task that starts on `start` (a milestone's is its own date).
pub fn end_date(start: &str, estimate_minutes: Option<i64>, milestone: bool) -> Result<String, CoreError> {
    let start = dates::to_working(dates::parse(start)?);
    let days = duration_days(estimate_minutes, milestone);
    Ok(dates::format(dates::from_working(start + (days - 1).max(0))))
}

// ---------------------------------------------------------------------------------------------
// Types the app reads and writes. JSON field names are camelCase.

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanProject {
    pub id: String,
    pub space_id: String,
    pub name: String,
    pub emoji: String,
    pub goal: String,
    pub start_date: Option<String>,
    pub target_date: Option<String>,
    pub archived: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Phase {
    /// The OpenBoard module's id.
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub emoji: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    pub id: String,
    pub name: String,
    pub emoji: String,
    pub color: String,
    pub key: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub spaces: Vec<Space>,
    pub projects: Vec<PlanProject>,
    pub phases: Vec<Phase>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTask {
    pub id: String,
    /// `KEY-number`, like `NIM-3`.
    pub key: String,
    pub space_id: String,
    pub project_id: Option<String>,
    pub phase_id: Option<String>,
    pub parent_id: Option<String>,
    pub title: String,
    pub notes: String,
    pub status: TaskStatus,
    pub priority: Priority,
    pub label_ids: Vec<String>,
    pub start_date: Option<String>,
    pub estimate_minutes: Option<i64>,
    pub deadline: Option<String>,
    pub deadline_flagged: bool,
    pub milestone: bool,
    /// The last working day, when the task has a start date.
    pub end_date: Option<String>,
    /// The scheduled end lands after the deadline.
    pub late: bool,
    /// Tasks this one waits for.
    pub predecessors: Vec<String>,
    /// Tasks that wait for this one.
    pub successors: Vec<String>,
    pub sort_order: i64,
    pub completed_at: Option<i64>,
    pub created_at: i64,
}

impl PlanTask {
    pub fn done(&self) -> bool {
        self.status == TaskStatus::Done
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewPlanTask {
    pub title: String,
    pub space_id: Option<String>,
    pub project_id: Option<String>,
    pub phase_id: Option<String>,
    pub parent_id: Option<String>,
    pub notes: Option<String>,
    pub priority: Option<Priority>,
    pub status: Option<TaskStatus>,
    pub start_date: Option<String>,
    pub estimate_minutes: Option<i64>,
    pub deadline: Option<String>,
    pub deadline_flagged: bool,
    pub milestone: bool,
}

fn double<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Some(Option::deserialize(deserializer)?))
}

/// A partial edit. A field left out stays; for the clearable ones, `null` clears.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlanTaskPatch {
    pub id: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub priority: Option<Priority>,
    pub status: Option<TaskStatus>,
    #[serde(deserialize_with = "double")]
    pub project_id: Option<Option<String>>,
    #[serde(deserialize_with = "double")]
    pub phase_id: Option<Option<String>>,
    #[serde(deserialize_with = "double")]
    pub start_date: Option<Option<String>>,
    #[serde(deserialize_with = "double")]
    pub estimate_minutes: Option<Option<i64>>,
    #[serde(deserialize_with = "double")]
    pub deadline: Option<Option<String>>,
    pub deadline_flagged: Option<bool>,
    pub milestone: Option<bool>,
}

/// A task the scheduler moved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    pub id: String,
    pub title: String,
    pub from: Option<String>,
    pub to: String,
}

/// What an edit did: the task as saved, and what the scheduler moved because of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub task: PlanTask,
    pub moved: Vec<Moved>,
    /// Flagged tasks that the moves made late.
    pub newly_late: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartDate {
    pub id: String,
    pub start_date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    pub task_id: String,
    pub title: String,
    pub date: String,
    /// When the task is now planned to end (a milestone: its date), if scheduled.
    pub planned_end: Option<String>,
    pub late: bool,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekDay {
    pub date: String,
    /// Tasks at work that day.
    pub task_ids: Vec<String>,
    /// Flagged deadlines that fall that day.
    pub deadline_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayView {
    pub date: String,
    pub overdue: Vec<String>,
    pub today: Vec<String>,
    /// Done today, so a ticked task stays in place until tomorrow.
    pub done_today: Vec<String>,
    /// Flagged deadlines in the next 14 days, and any flagged task now planned past its deadline.
    pub deadlines: Vec<Deadline>,
    /// Monday to Friday of this week.
    pub week: Vec<WeekDay>,
    /// Minutes of work in `today`, a working day at most for each task.
    pub minutes_today: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub task_id: String,
    /// `start`, `deadline-1d` or `deadline`.
    pub kind: String,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAdd {
    pub title: String,
    pub space_id: Option<String>,
    pub project_id: Option<String>,
    pub estimate_minutes: Option<i64>,
    pub start_date: Option<String>,
    pub deadline: Option<String>,
    pub deadline_flagged: bool,
    pub milestone: bool,
}

// ---------------------------------------------------------------------------------------------
// The scheduler, on plain data.

/// One task as the scheduler sees it.
#[derive(Debug, Clone)]
pub struct Slot {
    pub id: String,
    pub start: Option<String>,
    pub estimate_minutes: Option<i64>,
    pub milestone: bool,
    pub done: bool,
}

/// New start dates: for each task with a predecessor, the later of its own start and the end of
/// every task it waits for. `links` are (predecessor, successor). Returns (id, old, new) per move,
/// in dependency order.
pub fn schedule(slots: &[Slot], links: &[(String, String)]) -> Vec<(String, Option<String>, String)> {
    let index: HashMap<&str, usize> = slots.iter().enumerate().map(|(i, s)| (s.id.as_str(), i)).collect();
    let mut preds: Vec<Vec<usize>> = vec![Vec::new(); slots.len()];
    let mut succs: Vec<Vec<usize>> = vec![Vec::new(); slots.len()];
    for (before, after) in links {
        if let (Some(&b), Some(&a)) = (index.get(before.as_str()), index.get(after.as_str())) {
            preds[a].push(b);
            succs[b].push(a);
        }
    }
    let mut waiting: Vec<usize> = preds.iter().map(Vec::len).collect();
    let mut queue: VecDeque<usize> = (0..slots.len()).filter(|&i| waiting[i] == 0).collect();
    // Working-day start and end (exclusive) of each scheduled task.
    let mut start: Vec<Option<i64>> =
        slots.iter().map(|s| s.start.as_deref().and_then(|d| dates::parse(d).ok()).map(dates::to_working)).collect();
    let mut end: Vec<Option<i64>> = vec![None; slots.len()];
    let mut moves = Vec::new();
    while let Some(i) = queue.pop_front() {
        let slot = &slots[i];
        let earliest = preds[i].iter().filter_map(|&p| end[p]).max();
        if let Some(earliest) = earliest
            && !slot.done
            && start[i].is_none_or(|s| s < earliest)
        {
            start[i] = Some(earliest);
            moves.push((slot.id.clone(), slot.start.clone(), dates::format(dates::from_working(earliest))));
        }
        end[i] = start[i].map(|s| s + duration_days(slot.estimate_minutes, slot.milestone));
        for &n in &succs[i] {
            waiting[n] -= 1;
            if waiting[n] == 0 {
                queue.push_back(n);
            }
        }
    }
    moves
}

// ---------------------------------------------------------------------------------------------
// Store access.

#[derive(Debug, Clone, Default)]
struct Meta {
    project_id: Option<String>,
    parent_id: Option<String>,
    start_date: Option<String>,
    estimate_minutes: Option<i64>,
    deadline_flagged: bool,
    milestone: bool,
}

fn metas(conn: &Connection) -> Result<HashMap<String, Meta>, CoreError> {
    let mut statement = conn.prepare_cached(
        "SELECT task_id, plan_project_id, parent_id, start_date, estimate_minutes, deadline_flagged, is_milestone FROM plan_task",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            Meta {
                project_id: row.get(1)?,
                parent_id: row.get(2)?,
                start_date: row.get(3)?,
                estimate_minutes: row.get(4)?,
                deadline_flagged: row.get(5)?,
                milestone: row.get(6)?,
            },
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn meta(conn: &Connection, task_id: &str) -> Result<Meta, CoreError> {
    Ok(conn
        .query_row(
            "SELECT plan_project_id, parent_id, start_date, estimate_minutes, deadline_flagged, is_milestone FROM plan_task WHERE task_id = ?1",
            [task_id],
            |row| {
                Ok(Meta {
                    project_id: row.get(0)?,
                    parent_id: row.get(1)?,
                    start_date: row.get(2)?,
                    estimate_minutes: row.get(3)?,
                    deadline_flagged: row.get(4)?,
                    milestone: row.get(5)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}

fn write_meta(conn: &Connection, task_id: &str, meta: &Meta) -> Result<(), CoreError> {
    conn.prepare_cached(
        "INSERT INTO plan_task (task_id, plan_project_id, parent_id, start_date, estimate_minutes, deadline_flagged, is_milestone)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (task_id) DO UPDATE SET plan_project_id = excluded.plan_project_id, parent_id = excluded.parent_id,
             start_date = excluded.start_date, estimate_minutes = excluded.estimate_minutes,
             deadline_flagged = excluded.deadline_flagged, is_milestone = excluded.is_milestone",
    )?
    .execute(params![
        task_id,
        meta.project_id,
        meta.parent_id,
        meta.start_date,
        meta.estimate_minutes,
        meta.deadline_flagged,
        meta.milestone
    ])?;
    Ok(())
}

fn blocks_links(conn: &Connection) -> Result<Vec<(String, String)>, CoreError> {
    let mut statement = conn.prepare_cached(
        "SELECT l.source_item, l.target_item FROM item_link l
         JOIN task s ON s.id = l.source_item JOIN task t ON t.id = l.target_item
         WHERE l.kind = 'blocks' AND s.archived_at IS NULL AND t.archived_at IS NULL",
    )?;
    let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn plan_project_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PlanProject> {
    Ok(PlanProject {
        id: row.get(0)?,
        space_id: row.get(1)?,
        name: row.get(2)?,
        emoji: row.get(3)?,
        goal: row.get(4)?,
        start_date: row.get(5)?,
        target_date: row.get(6)?,
        archived: row.get(7)?,
        sort_order: row.get(8)?,
    })
}

const PLAN_PROJECT_COLUMNS: &str = "id, space_id, name, emoji, goal, start_date, target_date, archived, sort_order";

fn plan_project(conn: &Connection, id: &str) -> Result<PlanProject, CoreError> {
    let sql = format!("SELECT {PLAN_PROJECT_COLUMNS} FROM plan_project WHERE id = ?1");
    conn.query_row(&sql, [id], plan_project_row).optional()?.ok_or_else(|| CoreError::not_found(id))
}

fn phases(conn: &Connection, project_id: Option<&str>) -> Result<Vec<Phase>, CoreError> {
    let mut statement = conn.prepare_cached(
        "SELECT m.id, p.plan_project_id, m.name, p.emoji, m.sort_order FROM plan_phase p JOIN module m ON m.id = p.module_id
         WHERE ?1 IS NULL OR p.plan_project_id = ?1 ORDER BY p.plan_project_id, m.sort_order, m.name",
    )?;
    let rows = statement.query_map([project_id], |row| {
        Ok(Phase {
            id: row.get(0)?,
            project_id: row.get(1)?,
            name: row.get(2)?,
            emoji: row.get(3)?,
            sort_order: row.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn space_of(project: &Project) -> Space {
    Space {
        id: project.id.clone(),
        name: project.name.clone(),
        emoji: project.icon.clone(),
        color: project.color.clone(),
        key: project.key.clone(),
        sort_order: project.sort_order,
    }
}

fn normalized_date(value: Option<String>) -> Result<Option<String>, CoreError> {
    match value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
        Some(date) => {
            validate_date(&date)?;
            Ok(Some(date))
        }
        None => Ok(None),
    }
}

fn normalized_start(value: Option<String>) -> Result<Option<String>, CoreError> {
    Ok(normalized_date(value)?.map(|d| dates::format(dates::next_working(dates::parse(&d).unwrap_or_default()))))
}

fn normalized_estimate(value: Option<i64>) -> Result<Option<i64>, CoreError> {
    match value {
        Some(minutes) if minutes < 0 => Err(CoreError::invalid("An estimate cannot be negative.")),
        Some(0) | None => Ok(None),
        Some(minutes) => Ok(Some(minutes)),
    }
}

/// `90` → `1h 30m`, `960` → `2d`.
pub fn format_estimate(minutes: i64) -> String {
    if minutes >= DAY_MINUTES && minutes % (DAY_MINUTES / 2) == 0 {
        let days = minutes as f64 / DAY_MINUTES as f64;
        return if days.fract() == 0.0 { format!("{}d", days as i64) } else { format!("{days}d") };
    }
    let (h, m) = (minutes / 60, minutes % 60);
    match (h, m) {
        (0, m) => format!("{m}m"),
        (h, 0) => format!("{h}h"),
        (h, m) => format!("{h}h {m}m"),
    }
}

/// `2d`, `3h`, `45m`, `1.5d`, `1h30m` → minutes.
pub fn parse_estimate(text: &str) -> Option<i64> {
    let text = text.trim().to_lowercase().replace(' ', "");
    if text.is_empty() {
        return None;
    }
    let mut total = 0.0;
    let mut number = String::new();
    let mut any = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_ascii_digit() || c == '.' || c == ',' {
            number.push(if c == ',' { '.' } else { c });
            continue;
        }
        let value: f64 = number.parse().ok()?;
        number.clear();
        let unit = match c {
            'd' => DAY_MINUTES as f64,
            'h' => 60.0,
            'm' => {
                if chars.peek() == Some(&'i') {
                    chars.next();
                    if chars.peek() == Some(&'n') {
                        chars.next();
                    }
                }
                1.0
            }
            'w' => 5.0 * DAY_MINUTES as f64,
            _ => return None,
        };
        total += value * unit;
        any = true;
    }
    if !number.is_empty() {
        return None;
    }
    any.then(|| total.round() as i64).filter(|&m| m > 0)
}

impl ProjectStore {
    // --- Spaces, Projects and Phases ----------------------------------------------------------

    pub fn planner_overview(&self) -> Result<Overview, CoreError> {
        let conn = self.connection();
        let spaces = db::projects(&conn, false)?.iter().map(space_of).collect();
        let sql = format!(
            "SELECT {PLAN_PROJECT_COLUMNS} FROM plan_project WHERE archived = 0 ORDER BY sort_order, created_at"
        );
        let mut statement = conn.prepare_cached(&sql)?;
        let projects = statement.query_map([], plan_project_row)?.collect::<Result<_, _>>()?;
        Ok(Overview { spaces, projects, phases: phases(&conn, None)? })
    }

    pub fn create_space(&self, name: String, emoji: String) -> Result<Space, CoreError> {
        let draft = NewProject { icon: emoji, ..NewProject::named(name) };
        Ok(space_of(&self.create_project_from(draft)?))
    }

    pub fn update_space(&self, id: String, name: String, emoji: String) -> Result<Space, CoreError> {
        let project = db::project(&self.connection(), &id)?;
        let project = Project { name, icon: emoji.trim().to_string(), ..project };
        Ok(space_of(&self.update_project(project)?))
    }

    /// A new Project in `space_id`; with `phases`, it starts with Discovery, Design, Build, Test and Launch.
    pub fn create_plan_project(
        &self,
        space_id: String,
        name: String,
        emoji: String,
        goal: String,
        with_phases: bool,
    ) -> Result<PlanProject, CoreError> {
        let name = required_text(&name, "Project name")?;
        let project = {
            let mut handle = self.connection();
            let conn = db::write(&mut handle)?;
            db::project(&conn, &space_id)?;
            let sort_order: i64 =
                conn.query_row("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM plan_project", [], |row| row.get(0))?;
            let project = PlanProject {
                id: db::new_id(),
                space_id,
                name,
                emoji: emoji.trim().to_string(),
                goal: goal.trim().to_string(),
                start_date: None,
                target_date: None,
                archived: false,
                sort_order,
            };
            conn.execute(
                "INSERT INTO plan_project (id, space_id, name, emoji, goal, archived, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
                params![project.id, project.space_id, project.name, project.emoji, project.goal, project.sort_order, db::now_millis()],
            )?;
            conn.commit()?;
            project
        };
        if with_phases {
            for (name, emoji) in DEFAULT_PHASES {
                self.create_phase(project.id.clone(), name.to_string(), emoji.to_string())?;
            }
        }
        Ok(project)
    }

    pub fn update_plan_project(&self, project: PlanProject) -> Result<PlanProject, CoreError> {
        let name = required_text(&project.name, "Project name")?;
        let start_date = normalized_date(project.start_date)?;
        let target_date = normalized_date(project.target_date)?;
        let conn = self.connection();
        let saved = plan_project(&conn, &project.id)?;
        conn.execute(
            "UPDATE plan_project SET name = ?2, emoji = ?3, goal = ?4, start_date = ?5, target_date = ?6, archived = ?7 WHERE id = ?1",
            params![saved.id, name, project.emoji.trim(), project.goal.trim(), start_date, target_date, project.archived],
        )?;
        plan_project(&conn, &saved.id)
    }

    /// Deletes the Project and its phases. Its tasks are archived, with their history.
    pub fn delete_plan_project(&self, id: String) -> Result<(), CoreError> {
        let (task_ids, phase_ids) = {
            let conn = self.connection();
            plan_project(&conn, &id)?;
            let mut statement = conn.prepare("SELECT task_id FROM plan_task WHERE plan_project_id = ?1")?;
            let tasks: Vec<String> = statement.query_map([&id], |row| row.get(0))?.collect::<Result<_, _>>()?;
            let phases: Vec<String> = phases(&conn, Some(&id))?.into_iter().map(|p| p.id).collect();
            (tasks, phases)
        };
        for task in task_ids {
            self.archive_task(task)?;
        }
        for phase in phase_ids {
            self.delete_module(phase)?;
        }
        self.connection().execute("DELETE FROM plan_project WHERE id = ?1", [&id])?;
        Ok(())
    }

    pub fn create_phase(&self, project_id: String, name: String, emoji: String) -> Result<Phase, CoreError> {
        let project = plan_project(&self.connection(), &project_id)?;
        let module = self.create_module(project.space_id, name, String::new())?;
        self.connection().execute(
            "INSERT INTO plan_phase (module_id, plan_project_id, emoji) VALUES (?1, ?2, ?3)",
            params![module.id, project.id, emoji.trim()],
        )?;
        Ok(Phase {
            id: module.id,
            project_id: project.id,
            name: module.name,
            emoji: emoji.trim().to_string(),
            sort_order: module.sort_order,
        })
    }

    pub fn update_phase(&self, id: String, name: String, emoji: String) -> Result<Phase, CoreError> {
        let module = db::module(&self.connection(), &id)?;
        self.update_module(crate::model::Module { name, ..module })?;
        let conn = self.connection();
        conn.execute("UPDATE plan_phase SET emoji = ?2 WHERE module_id = ?1", params![id, emoji.trim()])?;
        phases(&conn, None)?.into_iter().find(|p| p.id == id).ok_or_else(|| CoreError::not_found(&id))
    }

    /// Puts the phase at `index` among its Project's phases.
    pub fn move_phase(&self, id: String, index: u32) -> Result<Vec<Phase>, CoreError> {
        let mut handle = self.connection();
        let conn = db::write(&mut handle)?;
        let all = phases(&conn, None)?;
        let phase = all.iter().find(|p| p.id == id).ok_or_else(|| CoreError::not_found(&id))?.clone();
        let mut order: Vec<String> =
            all.iter().filter(|p| p.project_id == phase.project_id && p.id != id).map(|p| p.id.clone()).collect();
        order.insert((index as usize).min(order.len()), id);
        for (position, module) in order.iter().enumerate() {
            conn.execute("UPDATE module SET sort_order = ?2 WHERE id = ?1", params![module, position as i64 + 1])?;
        }
        let result = phases(&conn, Some(&phase.project_id))?;
        conn.commit()?;
        Ok(result)
    }

    /// Deletes the phase; its tasks stay in the Project, without a phase.
    pub fn delete_phase(&self, id: String) -> Result<(), CoreError> {
        self.delete_module(id)
    }

    // --- Tasks --------------------------------------------------------------------------------

    /// Every open or done task that isn't archived, with its plan.
    pub fn plan_tasks(&self) -> Result<Vec<PlanTask>, CoreError> {
        let conn = self.connection();
        let spaces = db::projects(&conn, true)?;
        let metas = metas(&conn)?;
        let links = blocks_links(&conn)?;
        let mut preds: HashMap<String, Vec<String>> = HashMap::new();
        let mut succs: HashMap<String, Vec<String>> = HashMap::new();
        for (before, after) in &links {
            preds.entry(after.clone()).or_default().push(before.clone());
            succs.entry(before.clone()).or_default().push(after.clone());
        }
        let mut result = Vec::new();
        for space in &spaces {
            for task in db::tasks_in_project(&conn, &space.id)? {
                let meta = metas.get(&task.id).cloned().unwrap_or_default();
                result.push(plan_task_of(space, task, meta, &mut preds, &mut succs));
            }
        }
        Ok(result)
    }

    pub fn plan_task(&self, id: String) -> Result<PlanTask, CoreError> {
        let conn = self.connection();
        let task = db::task(&conn, &id)?;
        let space = db::project(&conn, &task.project_id)?;
        let meta = meta(&conn, &id)?;
        let mut preds: HashMap<String, Vec<String>> = HashMap::new();
        let mut succs: HashMap<String, Vec<String>> = HashMap::new();
        for (before, after) in blocks_links(&conn)? {
            if after == id {
                preds.entry(after.clone()).or_default().push(before.clone());
            }
            if before == id {
                succs.entry(before).or_default().push(after);
            }
        }
        Ok(plan_task_of(&space, task, meta, &mut preds, &mut succs))
    }

    pub fn create_plan_task(&self, draft: NewPlanTask) -> Result<Change, CoreError> {
        let title = required_text(&draft.title, "Task title")?;
        let start_date = normalized_start(draft.start_date)?;
        let deadline = normalized_date(draft.deadline)?;
        let estimate_minutes = normalized_estimate(draft.estimate_minutes)?;
        // Where it goes: a subtask goes with its parent, a phase with its Project, a Project with its Space.
        let (space_id, project_id, phase_id, parent_id) = {
            let conn = self.connection();
            let mut project_id = draft.project_id.filter(|p| !p.is_empty());
            let mut phase_id = draft.phase_id.filter(|p| !p.is_empty());
            let parent_id = draft.parent_id.filter(|p| !p.is_empty());
            let mut space_id = draft.space_id.filter(|s| !s.is_empty());
            if let Some(parent) = &parent_id {
                let task = db::task(&conn, parent)?;
                let parent_meta = meta(&conn, parent)?;
                space_id = Some(task.project_id);
                project_id = parent_meta.project_id;
                phase_id = task.module_id;
            }
            if let Some(phase) = &phase_id {
                let found = phases(&conn, None)?.into_iter().find(|p| &p.id == phase);
                let found = found.ok_or_else(|| CoreError::not_found(phase))?;
                project_id = Some(found.project_id);
            }
            if let Some(project) = &project_id {
                space_id = Some(plan_project(&conn, project)?.space_id);
            }
            let space_id = match space_id {
                Some(space) => space,
                None => db::projects(&conn, false)?
                    .first()
                    .map(|p| p.id.clone())
                    .ok_or_else(|| CoreError::invalid("Create a Space first."))?,
            };
            (space_id, project_id, phase_id, parent_id)
        };
        let status = draft.status.unwrap_or(TaskStatus::Todo);
        let lane = {
            let conn = self.connection();
            match db::first_lane_with_status(&conn, &space_id, status)? {
                Some(lane) => lane,
                None => db::first_lane_with_status(&conn, &space_id, TaskStatus::Todo)?
                    .ok_or_else(|| CoreError::invalid("This Space has no To Do lane."))?,
            }
        };
        let created = self.create_task(lane.id, title, false)?;
        let edited = TaskItem {
            notes: draft.notes.unwrap_or_default(),
            priority: draft.priority.unwrap_or(Priority::NoPriority),
            due_date: deadline,
            module_id: phase_id,
            ..created.clone()
        };
        let id = created.id.clone();
        if edited != created {
            self.update_task(edited)?;
        }
        {
            let conn = self.connection();
            let meta = Meta {
                project_id,
                parent_id,
                start_date,
                estimate_minutes,
                deadline_flagged: draft.deadline_flagged,
                milestone: draft.milestone,
            };
            write_meta(&conn, &id, &meta)?;
        }
        self.after_edit(id, HashSet::new())
    }

    pub fn update_plan_task(&self, patch: PlanTaskPatch) -> Result<Change, CoreError> {
        let id = patch.id.clone();
        let saved = self.task(id.clone())?.ok_or_else(|| CoreError::not_found(&id))?;
        let late_before = self.late_ids()?;
        // OpenBoard's own fields.
        let mut edited = saved.clone();
        if let Some(title) = patch.title {
            edited.title = required_text(&title, "Task title")?;
        }
        if let Some(notes) = patch.notes {
            edited.notes = notes;
        }
        if let Some(priority) = patch.priority {
            edited.priority = priority;
        }
        if let Some(deadline) = patch.deadline {
            edited.due_date = normalized_date(deadline)?;
        }
        let mut new_meta = meta(&self.connection(), &id)?;
        let old_meta = new_meta.clone();
        if let Some(phase) = patch.phase_id {
            let phase = phase.filter(|p| !p.is_empty());
            if let Some(phase) = &phase {
                let found = phases(&self.connection(), None)?.into_iter().find(|p| &p.id == phase);
                let found = found.ok_or_else(|| CoreError::not_found(phase))?;
                new_meta.project_id = Some(found.project_id);
            }
            edited.module_id = phase;
        }
        if let Some(project) = patch.project_id {
            let project = project.filter(|p| !p.is_empty());
            if let Some(project) = &project {
                let found = plan_project(&self.connection(), project)?;
                if found.space_id != saved.project_id {
                    return Err(CoreError::invalid("A task can only move to a Project in its own Space."));
                }
            }
            if project != new_meta.project_id {
                edited.module_id = None;
            }
            new_meta.project_id = project;
        }
        if edited != saved {
            self.update_task(edited)?;
        }
        if let Some(status) = patch.status
            && status != saved.status
        {
            self.set_task_status(id.clone(), status)?;
        }
        // The plan's fields.
        if let Some(start) = patch.start_date {
            new_meta.start_date = normalized_start(start)?;
        }
        if let Some(estimate) = patch.estimate_minutes {
            new_meta.estimate_minutes = normalized_estimate(estimate)?;
        }
        if let Some(flagged) = patch.deadline_flagged {
            new_meta.deadline_flagged = flagged;
        }
        if let Some(milestone) = patch.milestone {
            new_meta.milestone = milestone;
        }
        {
            let conn = self.connection();
            write_meta(&conn, &id, &new_meta)?;
            let actor = self.current_actor();
            let text = |v: &Option<String>| v.clone().unwrap_or_default();
            let est = |v: Option<i64>| v.map(format_estimate).unwrap_or_default();
            if old_meta.start_date != new_meta.start_date {
                record(&conn, &id, "start", &text(&old_meta.start_date), &text(&new_meta.start_date), &actor)?;
            }
            if old_meta.estimate_minutes != new_meta.estimate_minutes {
                record(
                    &conn,
                    &id,
                    "estimate",
                    &est(old_meta.estimate_minutes),
                    &est(new_meta.estimate_minutes),
                    &actor,
                )?;
            }
            if old_meta.deadline_flagged != new_meta.deadline_flagged {
                let flag = |b: bool| if b { "important" } else { "" };
                record(
                    &conn,
                    &id,
                    "deadline flag",
                    flag(old_meta.deadline_flagged),
                    flag(new_meta.deadline_flagged),
                    &actor,
                )?;
            }
            if old_meta.milestone != new_meta.milestone {
                let flag = |b: bool| if b { "milestone" } else { "task" };
                record(&conn, &id, "kind", flag(old_meta.milestone), flag(new_meta.milestone), &actor)?;
            }
        }
        self.after_edit(id, late_before)
    }

    /// Done or open again. A done task keeps its dates and is never moved.
    pub fn set_plan_task_done(&self, id: String, done: bool) -> Result<Change, CoreError> {
        let status = if done { TaskStatus::Done } else { TaskStatus::Todo };
        self.update_plan_task(PlanTaskPatch { id, status: Some(status), ..PlanTaskPatch::default() })
    }

    /// Archives the task and its subtasks (they stay in History and can be restored).
    pub fn archive_plan_task(&self, id: String) -> Result<(), CoreError> {
        let children: Vec<String> = {
            let conn = self.connection();
            let mut statement = conn.prepare("SELECT task_id FROM plan_task WHERE parent_id = ?1")?;
            statement.query_map([&id], |row| row.get(0))?.collect::<Result<_, _>>()?
        };
        for child in children {
            self.archive_task(child)?;
        }
        self.archive_task(id)?;
        Ok(())
    }

    /// "`successor` waits for `predecessor`". Refuses a loop. Moves `successor` and what follows later if needed.
    pub fn add_dependency(&self, predecessor: String, successor: String) -> Result<Change, CoreError> {
        let late_before = self.late_ids()?;
        self.create_item_link(predecessor, LinkKind::Blocks, Some(successor.clone()), None)?;
        self.after_edit(successor, late_before)
    }

    pub fn remove_dependency(&self, predecessor: String, successor: String) -> Result<(), CoreError> {
        let link = self
            .item_links(Some(predecessor.clone()))?
            .into_iter()
            .find(|l| {
                l.kind == LinkKind::Blocks
                    && l.source_item == predecessor
                    && l.target_item.as_deref() == Some(&successor)
            })
            .ok_or_else(|| CoreError::invalid("Those tasks are not linked."))?;
        self.delete_item_link(link.id)
    }

    /// Sets start dates as given, without pushing anything: Undo after a push.
    pub fn set_start_dates(&self, starts: Vec<StartDate>) -> Result<(), CoreError> {
        let mut handle = self.connection();
        let conn = db::write(&mut handle)?;
        let actor = self.current_actor();
        for start in starts {
            let mut m = meta(&conn, &start.id)?;
            let new = normalized_start(start.start_date)?;
            if m.start_date != new {
                record(
                    &conn,
                    &start.id,
                    "start",
                    &m.start_date.clone().unwrap_or_default(),
                    &new.clone().unwrap_or_default(),
                    &actor,
                )?;
                m.start_date = new;
                write_meta(&conn, &start.id, &m)?;
            }
        }
        conn.commit()?;
        Ok(())
    }

    /// Runs the scheduler over every task and saves what it moved.
    pub fn reschedule(&self) -> Result<Vec<Moved>, CoreError> {
        let mut handle = self.connection();
        let conn = db::write(&mut handle)?;
        let metas = metas(&conn)?;
        let links = blocks_links(&conn)?;
        let mut slots = Vec::new();
        let mut titles = HashMap::new();
        for space in db::projects(&conn, true)? {
            for task in db::tasks_in_project(&conn, &space.id)? {
                let meta = metas.get(&task.id).cloned().unwrap_or_default();
                titles.insert(task.id.clone(), task.title.clone());
                slots.push(Slot {
                    id: task.id.clone(),
                    start: meta.start_date,
                    estimate_minutes: meta.estimate_minutes,
                    milestone: meta.milestone,
                    done: task.status == TaskStatus::Done,
                });
            }
        }
        let mut moved = Vec::new();
        for (id, from, to) in schedule(&slots, &links) {
            let mut m = metas.get(&id).cloned().unwrap_or_default();
            m.start_date = Some(to.clone());
            write_meta(&conn, &id, &m)?;
            record(&conn, &id, "start", &from.clone().unwrap_or_default(), &to, SCHEDULER)?;
            moved.push(Moved { title: titles.get(&id).cloned().unwrap_or_default(), id, from, to });
        }
        conn.commit()?;
        Ok(moved)
    }

    fn late_ids(&self) -> Result<HashSet<String>, CoreError> {
        Ok(self.plan_tasks()?.into_iter().filter(|t| t.late).map(|t| t.id).collect())
    }

    fn after_edit(&self, id: String, late_before: HashSet<String>) -> Result<Change, CoreError> {
        let moved = self.reschedule()?;
        let tasks = self.plan_tasks()?;
        let newly_late = tasks
            .iter()
            .filter(|t| t.late && t.deadline_flagged && !late_before.contains(&t.id))
            .map(|t| t.id.clone())
            .collect();
        let task = match tasks.into_iter().find(|t| t.id == id) {
            Some(task) => task,
            None => self.plan_task(id)?,
        };
        Ok(Change { task, moved, newly_late })
    }

    // --- Today, reminders, quick add ----------------------------------------------------------

    pub fn today_view(&self, today: String) -> Result<TodayView, CoreError> {
        let day = dates::parse(&today)?;
        let tasks = self.plan_tasks()?;
        Ok(today_of(&tasks, day))
    }

    /// Reminders due at `hour` (0 to 23) on `today` that weren't sent yet; marks them sent.
    /// Flagged deadlines: the day before at 9:00 and the morning of at 8:00. Task starts: 9:00.
    pub fn due_reminders(&self, today: String, hour: u32) -> Result<Vec<Reminder>, CoreError> {
        let day = dates::parse(&today)?;
        let tasks = self.plan_tasks()?;
        let mut due = Vec::new();
        for task in tasks.iter().filter(|t| !t.done() && t.parent_id.is_none()) {
            let deadline = task.deadline.as_deref().and_then(|d| dates::parse(d).ok());
            if task.deadline_flagged
                && let Some(deadline) = deadline
            {
                if deadline == day + 1 && hour >= 9 {
                    due.push(reminder(task, "deadline-1d", "Due tomorrow"));
                }
                if deadline == day && hour >= 8 {
                    due.push(reminder(task, "deadline", "Due today"));
                }
            }
            if !task.milestone
                && task.start_date.as_deref().and_then(|d| dates::parse(d).ok()) == Some(day)
                && hour >= 9
            {
                let body = match task.estimate_minutes {
                    Some(m) => format!("Starts today · {}", format_estimate(m)),
                    None => "Starts today".to_string(),
                };
                due.push(Reminder { task_id: task.id.clone(), kind: "start".into(), title: task.title.clone(), body });
            }
        }
        let conn = self.connection();
        let mut fresh = Vec::new();
        for r in due {
            let inserted = conn.execute(
                "INSERT OR IGNORE INTO plan_reminder (task_id, kind, fire_date, sent_at) VALUES (?1, ?2, ?3, ?4)",
                params![r.task_id, r.kind, today, db::now_millis()],
            )?;
            if inserted > 0 {
                fresh.push(r);
            }
        }
        Ok(fresh)
    }

    /// Reads "Write PRD 2d fri #Nimbus" into a title, an estimate, a start date and a place.
    /// `!` or ⭐ flags the deadline; "due fri" sets one; "milestone" makes it a milestone.
    pub fn parse_quick_add(&self, text: String, today: String) -> Result<QuickAdd, CoreError> {
        let overview = self.planner_overview()?;
        parse_quick_add(&text, &today, &overview)
    }
}

fn reminder(task: &PlanTask, kind: &str, when: &str) -> Reminder {
    Reminder {
        task_id: task.id.clone(),
        kind: kind.into(),
        title: format!("⭐ {}", task.title),
        body: if task.late { format!("{when} · now planned to finish late") } else { when.to_string() },
    }
}

fn plan_task_of(
    space: &Project,
    task: TaskItem,
    meta: Meta,
    preds: &mut HashMap<String, Vec<String>>,
    succs: &mut HashMap<String, Vec<String>>,
) -> PlanTask {
    let end = meta.start_date.as_deref().and_then(|s| end_date(s, meta.estimate_minutes, meta.milestone).ok());
    let late = match (&end, &task.due_date) {
        (Some(end), Some(deadline)) => task.status != TaskStatus::Done && end > deadline,
        _ => false,
    };
    PlanTask {
        key: format!("{}-{}", space.key, task.number),
        space_id: space.id.clone(),
        project_id: meta.project_id,
        phase_id: task.module_id,
        parent_id: meta.parent_id,
        predecessors: preds.remove(&task.id).unwrap_or_default(),
        successors: succs.remove(&task.id).unwrap_or_default(),
        title: task.title,
        notes: task.notes,
        status: task.status,
        priority: task.priority,
        label_ids: task.label_ids,
        start_date: meta.start_date,
        estimate_minutes: meta.estimate_minutes,
        deadline: task.due_date,
        deadline_flagged: meta.deadline_flagged,
        milestone: meta.milestone,
        end_date: end,
        late,
        sort_order: task.sort_order,
        completed_at: task.completed_at,
        created_at: task.created_at,
        id: task.id,
    }
}

/// The Today screen for `day` (days since 1970), from every task.
pub fn today_of(tasks: &[PlanTask], day: i64) -> TodayView {
    let date = |d: &Option<String>| d.as_deref().and_then(|v| dates::parse(v).ok());
    let mut overdue = Vec::new();
    let mut today = Vec::new();
    let mut done_today = Vec::new();
    let mut minutes = 0;
    let start_of_day_ms = day * 86_400_000;
    let mut sorted: Vec<&PlanTask> = tasks.iter().collect();
    sorted.sort_by_key(|t| (t.start_date.clone(), t.sort_order));
    for task in &sorted {
        if task.done() {
            if task.completed_at.is_some_and(|at| at >= start_of_day_ms - 14 * 3_600_000)
                && (date(&task.start_date).is_some_and(|s| s <= day) || date(&task.deadline).is_some_and(|d| d <= day))
            {
                done_today.push(task.id.clone());
            }
            continue;
        }
        let start = date(&task.start_date);
        let end = date(&task.end_date);
        let deadline = date(&task.deadline);
        if deadline.is_some_and(|d| d < day) || (!task.milestone && end.is_some_and(|e| e < day) && deadline.is_none())
        {
            overdue.push(task.id.clone());
        } else if deadline == Some(day) || start.is_some_and(|s| s <= day) && end.is_some_and(|e| e >= day) {
            if task.milestone && start != Some(day) && deadline != Some(day) {
                continue;
            }
            today.push(task.id.clone());
            minutes += task.estimate_minutes.unwrap_or(0).min(DAY_MINUTES);
        }
    }
    let mut deadlines: Vec<Deadline> = tasks
        .iter()
        .filter(|t| t.deadline_flagged && t.parent_id.is_none())
        .filter_map(|t| {
            let d = date(&t.deadline)?;
            let soon = d >= day && d <= day + 14;
            (soon || (t.late && !t.done())).then(|| Deadline {
                task_id: t.id.clone(),
                title: t.title.clone(),
                date: t.deadline.clone().unwrap_or_default(),
                planned_end: t.end_date.clone(),
                late: t.late,
                done: t.done(),
            })
        })
        .collect();
    deadlines.sort_by(|a, b| a.date.cmp(&b.date));
    let monday = day - dates::weekday(day);
    let week = (0..5)
        .map(|i| {
            let d = monday + i;
            let task_ids = sorted
                .iter()
                .filter(|t| !t.done() && t.parent_id.is_none() && !t.milestone)
                .filter(|t| date(&t.start_date).is_some_and(|s| s <= d) && date(&t.end_date).is_some_and(|e| e >= d))
                .map(|t| t.id.clone())
                .collect();
            let deadline_ids = tasks
                .iter()
                .filter(|t| t.deadline_flagged && date(&t.deadline) == Some(d))
                .map(|t| t.id.clone())
                .collect();
            WeekDay { date: dates::format(d), task_ids, deadline_ids }
        })
        .collect();
    TodayView { date: dates::format(day), overdue, today, done_today, deadlines, week, minutes_today: minutes }
}

/// A day word: today, tomorrow, a weekday (the next one, today included), or `YYYY-MM-DD`.
fn parse_day(word: &str, today: i64) -> Option<i64> {
    let w = word.to_lowercase();
    match w.as_str() {
        "today" | "tod" => return Some(today),
        "tomorrow" | "tmr" | "tom" => return Some(today + 1),
        _ => {}
    }
    const NAMES: [&str; 7] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    if w.len() >= 3
        && let Some(target) = NAMES.iter().position(|name| name.starts_with(&w) || (w.len() == 4 && w == name[..4]))
    {
        let diff = (target as i64 - dates::weekday(today)).rem_euclid(7);
        return Some(today + diff);
    }
    dates::parse(&w).ok()
}

pub fn parse_quick_add(text: &str, today: &str, overview: &Overview) -> Result<QuickAdd, CoreError> {
    let today = dates::parse(today)?;
    let mut result = QuickAdd::default();
    let mut title = Vec::new();
    let words: Vec<&str> = text.split_whitespace().collect();
    let squash = |s: &str| s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let mut i = 0;
    while i < words.len() {
        let word = words[i];
        let lower = word.to_lowercase();
        if let Some(place) = word.strip_prefix('#') {
            let place = squash(place);
            if let Some(project) = overview.projects.iter().find(|p| squash(&p.name) == place) {
                result.project_id = Some(project.id.clone());
                result.space_id = Some(project.space_id.clone());
            } else if let Some(space) =
                overview.spaces.iter().find(|s| squash(&s.name) == place || s.key.to_lowercase() == place)
            {
                result.space_id = Some(space.id.clone());
            } else {
                title.push(word);
            }
        } else if word == "!" || word == "⭐" {
            result.deadline_flagged = true;
        } else if lower == "milestone" && !result.milestone && i == words.len() - 1 {
            result.milestone = true;
        } else if lower == "due" && i + 1 < words.len() && parse_day(words[i + 1], today).is_some() {
            result.deadline = parse_day(words[i + 1], today).map(dates::format);
            i += 1;
        } else if result.estimate_minutes.is_none()
            && word.chars().next().is_some_and(|c| c.is_ascii_digit())
            && let Some(minutes) = parse_estimate(word)
        {
            result.estimate_minutes = Some(minutes);
        } else if result.start_date.is_none()
            && let Some(day) = parse_day(word, today)
        {
            result.start_date = Some(dates::format(dates::next_working(day)));
        } else {
            title.push(word);
        }
        i += 1;
    }
    // "!" with a day and no "due": that day is the deadline.
    if result.deadline_flagged && result.deadline.is_none() {
        result.deadline = result.start_date.clone();
    }
    result.title = title.join(" ");
    if result.title.is_empty() {
        return Err(CoreError::invalid("Type a title for the task."));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> std::sync::Arc<ProjectStore> {
        ProjectStore::open(crate::store::IN_MEMORY.to_string()).unwrap()
    }

    #[test]
    fn dates_round_trip_and_skip_weekends() {
        let d = dates::parse("2027-01-04").unwrap();
        assert_eq!(dates::format(d), "2027-01-04");
        assert_eq!(dates::weekday(d), 0, "4 Jan 2027 is a Monday");
        let fri = dates::parse("2027-01-08").unwrap();
        assert_eq!(dates::to_working(fri) + 1, dates::to_working(dates::parse("2027-01-11").unwrap()));
        assert_eq!(dates::format(dates::next_working(dates::parse("2027-01-09").unwrap())), "2027-01-11");
        assert_eq!(dates::format(dates::parse("2028-02-29").unwrap() + 1), "2028-03-01");
        assert_eq!(end_date("2027-01-07", Some(3 * DAY_MINUTES), false).unwrap(), "2027-01-11");
        assert_eq!(end_date("2027-01-07", Some(60), false).unwrap(), "2027-01-07");
        assert_eq!(end_date("2027-01-07", None, true).unwrap(), "2027-01-07");
    }

    #[test]
    fn estimates_parse_and_format() {
        assert_eq!(parse_estimate("2d"), Some(960));
        assert_eq!(parse_estimate("1.5d"), Some(720));
        assert_eq!(parse_estimate("3h"), Some(180));
        assert_eq!(parse_estimate("1h30m"), Some(90));
        assert_eq!(parse_estimate("45min"), Some(45));
        assert_eq!(parse_estimate("fri"), None);
        assert_eq!(parse_estimate("2"), None);
        assert_eq!(format_estimate(960), "2d");
        assert_eq!(format_estimate(720), "1.5d");
        assert_eq!(format_estimate(90), "1h 30m");
        assert_eq!(format_estimate(30), "30m");
    }

    #[test]
    fn schedule_pushes_only_later_and_never_moves_done_tasks() {
        let slot = |id: &str, start: &str, days: i64| Slot {
            id: id.into(),
            start: (!start.is_empty()).then(|| start.into()),
            estimate_minutes: Some(days * DAY_MINUTES),
            milestone: false,
            done: false,
        };
        let link = |a: &str, b: &str| (a.to_string(), b.to_string());
        // A (Mon 4 Jan, 4 days) → B (planned Wed 6 Jan) → C (planned Mon 25 Jan, far enough).
        let slots = vec![slot("a", "2027-01-04", 4), slot("b", "2027-01-06", 2), slot("c", "2027-01-25", 1)];
        let moves = schedule(&slots, &[link("a", "b"), link("b", "c")]);
        assert_eq!(moves, vec![("b".into(), Some("2027-01-06".into()), "2027-01-08".into())]);
        // A task with no start gets one from what it waits for.
        let slots = vec![slot("a", "2027-01-04", 5), slot("b", "", 1)];
        assert_eq!(schedule(&slots, &[link("a", "b")])[0].2, "2027-01-11");
        // Done tasks stay.
        let mut done = slot("b", "2027-01-04", 1);
        done.done = true;
        assert!(schedule(&[slot("a", "2027-01-04", 3), done], &[link("a", "b")]).is_empty());
        // A milestone right after its predecessor; the task after the milestone starts the same day.
        let mut ms = slot("m", "", 0);
        ms.milestone = true;
        let moves = schedule(&[slot("a", "2027-01-04", 2), ms, slot("c", "", 1)], &[link("a", "m"), link("m", "c")]);
        assert_eq!(moves[0].2, "2027-01-06");
        assert_eq!(moves[1].2, "2027-01-06");
    }

    #[test]
    fn slipping_a_task_pushes_its_chain_and_flags_late_deadlines() {
        let store = store();
        let space = store.create_space("Nimbus".into(), "🚀".into()).unwrap();
        let project = store
            .create_plan_project(space.id.clone(), "v2.0 launch".into(), "📦".into(), String::new(), true)
            .unwrap();
        let overview = store.planner_overview().unwrap();
        let phases: Vec<_> = overview.phases.iter().filter(|p| p.project_id == project.id).collect();
        assert_eq!(
            phases.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            ["Discovery", "Design", "Build", "Test", "Launch"]
        );
        let new = |title: &str, phase: usize, start: &str, days: i64| NewPlanTask {
            title: title.into(),
            phase_id: Some(phases[phase].id.clone()),
            start_date: Some(start.into()),
            estimate_minutes: Some(days * DAY_MINUTES),
            ..NewPlanTask::default()
        };
        let prd = store.create_plan_task(new("Write PRD", 1, "2027-01-11", 2)).unwrap().task;
        assert_eq!(prd.project_id.as_deref(), Some(project.id.as_str()));
        assert_eq!(prd.key, format!("{}-1", space.key));
        let wire = store.create_plan_task(new("Wireframes", 1, "2027-01-13", 3)).unwrap().task;
        let ship = store
            .create_plan_task(NewPlanTask {
                title: "Beta ships".into(),
                phase_id: Some(phases[4].id.clone()),
                start_date: Some("2027-01-18".into()),
                deadline: Some("2027-01-18".into()),
                deadline_flagged: true,
                milestone: true,
                ..NewPlanTask::default()
            })
            .unwrap()
            .task;
        assert!(store.add_dependency(prd.id.clone(), wire.id.clone()).unwrap().moved.is_empty());
        assert!(store.add_dependency(wire.id.clone(), ship.id.clone()).unwrap().moved.is_empty());
        assert!(store.add_dependency(ship.id.clone(), prd.id.clone()).is_err(), "a loop is refused");

        let change = store
            .update_plan_task(PlanTaskPatch {
                id: prd.id.clone(),
                estimate_minutes: Some(Some(4 * DAY_MINUTES)),
                ..PlanTaskPatch::default()
            })
            .unwrap();
        let moved: Vec<_> = change.moved.iter().map(|m| (m.title.as_str(), m.to.as_str())).collect();
        assert_eq!(moved, [("Wireframes", "2027-01-15"), ("Beta ships", "2027-01-20")]);
        assert_eq!(change.newly_late, std::slice::from_ref(&ship.id));
        let ship_now = store.plan_task(ship.id.clone()).unwrap();
        assert!(ship_now.late);

        // Today on Mon 11 Jan: the PRD, and the late milestone among the deadlines.
        let view = store.today_view("2027-01-11".into()).unwrap();
        assert_eq!(view.today, std::slice::from_ref(&prd.id));
        assert_eq!(view.minutes_today, DAY_MINUTES);
        assert!(view.deadlines.iter().any(|d| d.task_id == ship.id && d.late));
        assert_eq!(view.week.len(), 5);

        // Undo puts the starts back.
        store
            .update_plan_task(PlanTaskPatch {
                id: prd.id.clone(),
                estimate_minutes: Some(Some(2 * DAY_MINUTES)),
                ..PlanTaskPatch::default()
            })
            .unwrap();
        let back: Vec<StartDate> =
            change.moved.iter().map(|m| StartDate { id: m.id.clone(), start_date: m.from.clone() }).collect();
        store.set_start_dates(back).unwrap();
        assert!(!store.plan_task(ship.id.clone()).unwrap().late);
        assert!(store.reschedule().unwrap().is_empty());
    }

    #[test]
    fn subtasks_follow_their_parent_and_reminders_fire_once() {
        let store = store();
        let space = store.create_space("Personal".into(), "🏡".into()).unwrap();
        let parent = store
            .create_plan_task(NewPlanTask {
                title: "Renew passport".into(),
                space_id: Some(space.id.clone()),
                deadline: Some("2027-01-12".into()),
                deadline_flagged: true,
                ..NewPlanTask::default()
            })
            .unwrap()
            .task;
        let child = store
            .create_plan_task(NewPlanTask {
                title: "Photos".into(),
                parent_id: Some(parent.id.clone()),
                ..NewPlanTask::default()
            })
            .unwrap()
            .task;
        assert_eq!(child.parent_id.as_deref(), Some(parent.id.as_str()));
        assert_eq!(child.space_id, space.id);
        assert!(store.due_reminders("2027-01-11".into(), 8).unwrap().is_empty(), "9:00 the day before");
        let sent = store.due_reminders("2027-01-11".into(), 9).unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].kind, "deadline-1d");
        assert!(store.due_reminders("2027-01-11".into(), 10).unwrap().is_empty(), "sent once");
        assert_eq!(store.due_reminders("2027-01-12".into(), 8).unwrap()[0].kind, "deadline");
        store.set_plan_task_done(parent.id.clone(), true).unwrap();
        assert!(store.due_reminders("2027-01-12".into(), 8).unwrap().is_empty());
        store.archive_plan_task(parent.id.clone()).unwrap();
        assert!(store.plan_tasks().unwrap().is_empty());
    }

    #[test]
    fn quick_add_reads_estimate_day_and_place() {
        let store = store();
        let space = store.create_space("Nimbus".into(), "🚀".into()).unwrap();
        let project = store
            .create_plan_project(space.id.clone(), "Mobile beta".into(), "📱".into(), String::new(), false)
            .unwrap();
        // 2027-01-11 is a Monday.
        let q = store.parse_quick_add("Write PRD 2d fri #Nimbus".into(), "2027-01-11".into()).unwrap();
        assert_eq!(q.title, "Write PRD");
        assert_eq!(q.estimate_minutes, Some(960));
        assert_eq!(q.start_date.as_deref(), Some("2027-01-15"));
        assert_eq!(q.space_id.as_deref(), Some(space.id.as_str()));
        let q =
            store.parse_quick_add("Ship it ! due tomorrow #MobileBeta milestone".into(), "2027-01-11".into()).unwrap();
        assert_eq!(q.title, "Ship it");
        assert!(q.deadline_flagged && q.milestone);
        assert_eq!(q.deadline.as_deref(), Some("2027-01-12"));
        assert_eq!(q.project_id.as_deref(), Some(project.id.as_str()));
        let q = store.parse_quick_add("Renew passport tomorrow !".into(), "2027-01-11".into()).unwrap();
        assert_eq!(q.deadline.as_deref(), Some("2027-01-12"));
        let q = store.parse_quick_add("Call #unknown about 3 things".into(), "2027-01-11".into()).unwrap();
        assert_eq!(q.title, "Call #unknown about 3 things");
        assert!(store.parse_quick_add("2h".into(), "2027-01-11".into()).is_err());
    }
}
