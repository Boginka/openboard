//! Every call the planner app makes, as `call(store, name, args) -> JSON`.
//!
//! The desktop app sends these through one Tauri command; the dev server serves the same calls
//! over HTTP so the interface can run in a plain browser. The rules all live in the core.

use openboard_core::ProjectStore;
use openboard_core::planner::{NewPlanTask, PlanProject, PlanTaskPatch, StartDate};
use serde_json::{Value, json};

fn text(args: &Value, key: &str) -> Result<String, String> {
    args.get(key).and_then(Value::as_str).map(str::to_string).ok_or_else(|| format!("Missing '{key}'."))
}

fn text_or_empty(args: &Value, key: &str) -> String {
    args.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn parse<T: serde::de::DeserializeOwned>(args: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("Bad '{key}': {e}"))
}

fn ok<T: serde::Serialize>(value: Result<T, openboard_core::CoreError>) -> Result<Value, String> {
    value.map(|v| serde_json::to_value(v).unwrap_or(Value::Null)).map_err(|e| e.to_string())
}

/// Runs one call. Errors are messages for people.
pub fn call(store: &ProjectStore, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        // Reading
        "overview" => ok(store.planner_overview()),
        "tasks" => ok(store.plan_tasks()),
        "task" => ok(store.plan_task(text(args, "id")?)),
        "today" => ok(store.today_view(text(args, "date")?)),
        "labels" => ok(store.labels(text(args, "spaceId")?)),
        "history" => ok(store.task_history(text(args, "id")?)),
        "search" => {
            let hits = store.search_tasks(text(args, "query")?, 30).map_err(|e| e.to_string())?;
            Ok(json!(hits.into_iter().map(|t| t.id).collect::<Vec<_>>()))
        }
        "parseQuickAdd" => ok(store.parse_quick_add(text(args, "text")?, text(args, "date")?)),
        "dataVersion" => ok(store.data_version()),

        // Spaces, Projects, Phases
        "createSpace" => ok(store.create_space(text(args, "name")?, text_or_empty(args, "emoji"))),
        "updateSpace" => ok(store.update_space(text(args, "id")?, text(args, "name")?, text_or_empty(args, "emoji"))),
        "archiveSpace" => ok(store.set_project_archived(text(args, "id")?, true).map(|_| ())),
        "createProject" => ok(store.create_plan_project(
            text(args, "spaceId")?,
            text(args, "name")?,
            text_or_empty(args, "emoji"),
            text_or_empty(args, "goal"),
            args.get("withPhases").and_then(Value::as_bool).unwrap_or(true),
        )),
        "updateProject" => ok(store.update_plan_project(parse::<PlanProject>(args, "project")?)),
        "deleteProject" => ok(store.delete_plan_project(text(args, "id")?)),
        "createPhase" => {
            ok(store.create_phase(text(args, "projectId")?, text(args, "name")?, text_or_empty(args, "emoji")))
        }
        "updatePhase" => ok(store.update_phase(text(args, "id")?, text(args, "name")?, text_or_empty(args, "emoji"))),
        "movePhase" => {
            let index = args.get("index").and_then(Value::as_u64).unwrap_or(0) as u32;
            ok(store.move_phase(text(args, "id")?, index))
        }
        "deletePhase" => ok(store.delete_phase(text(args, "id")?)),

        // Tasks
        "createTask" => ok(store.create_plan_task(parse::<NewPlanTask>(args, "task")?)),
        "updateTask" => ok(store.update_plan_task(parse::<PlanTaskPatch>(args, "patch")?)),
        "setDone" => {
            ok(store.set_plan_task_done(text(args, "id")?, args.get("done").and_then(Value::as_bool).unwrap_or(true)))
        }
        "archiveTask" => ok(store.archive_plan_task(text(args, "id")?)),
        "restoreTask" => ok(store.restore_task(text(args, "id")?).map(|_| ())),
        "addDependency" => ok(store.add_dependency(text(args, "before")?, text(args, "after")?)),
        "removeDependency" => ok(store.remove_dependency(text(args, "before")?, text(args, "after")?)),
        "setStarts" => ok(store.set_start_dates(parse::<Vec<StartDate>>(args, "starts")?)),
        "setLabels" => ok(store.set_task_labels(text(args, "id")?, parse(args, "labelIds")?).map(|_| ())),
        "createLabel" => {
            let color = args.get("color").and_then(Value::as_str).unwrap_or("blue").to_string();
            ok(store.create_label(text(args, "spaceId")?, text(args, "name")?, color))
        }

        // Data
        "exportJson" => ok(store.export_json()),

        _ => Err(format!("Unknown call '{name}'.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls_round_trip_as_json() {
        let store = ProjectStore::open(":memory:".into()).unwrap();
        let space = call(&store, "createSpace", &json!({"name": "Nimbus", "emoji": "🚀"})).unwrap();
        let space_id = space["id"].as_str().unwrap();
        let project =
            call(&store, "createProject", &json!({"spaceId": space_id, "name": "v2.0", "emoji": "📦"})).unwrap();
        let overview = call(&store, "overview", &json!({})).unwrap();
        assert_eq!(overview["phases"].as_array().unwrap().len(), 5);
        let phase = overview["phases"][1]["id"].as_str().unwrap();
        let change = call(
            &store,
            "createTask",
            &json!({"task": {"title": "Write PRD", "phaseId": phase, "startDate": "2027-01-11", "estimateMinutes": 960}}),
        )
        .unwrap();
        assert_eq!(change["task"]["projectId"], project["id"]);
        assert_eq!(change["task"]["endDate"], "2027-01-12");
        let id = change["task"]["id"].as_str().unwrap();
        let change = call(&store, "updateTask", &json!({"patch": {"id": id, "deadline": "2027-01-11"}})).unwrap();
        assert_eq!(change["task"]["late"], true);
        let change = call(&store, "updateTask", &json!({"patch": {"id": id, "deadline": null}})).unwrap();
        assert_eq!(change["task"]["deadline"], Value::Null);
        assert!(call(&store, "nope", &json!({})).is_err());
        assert!(call(&store, "task", &json!({})).unwrap_err().contains("id"));
    }
}
