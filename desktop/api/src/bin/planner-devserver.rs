//! Serves the planner's calls over HTTP on 127.0.0.1, for working on the interface in a browser:
//! `POST /api {"cmd": "...", "args": {...}}`. Uses `PLANNER_STORE`, else `/tmp/planner-dev.sqlite`.
//! With `--seed`, an empty store gets sample Spaces, Projects and tasks.

use serde_json::{Value, json};

fn main() {
    let path = std::env::var("PLANNER_STORE").unwrap_or_else(|_| "/tmp/planner-dev.sqlite".into());
    let store = openboard_core::ProjectStore::open(path.clone()).expect("open the store");
    if std::env::args().any(|a| a == "--seed") {
        seed(&store);
    }
    let port = std::env::var("PLANNER_PORT").unwrap_or_else(|_| "1430".into());
    let server = tiny_http::Server::http(format!("127.0.0.1:{port}")).expect("listen");
    eprintln!("planner dev server on http://127.0.0.1:{port}/api, store {path}");
    for mut request in server.incoming_requests() {
        let mut body = String::new();
        let _ = request.as_reader().read_to_string(&mut body);
        let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
        let cmd = parsed["cmd"].as_str().unwrap_or_default();
        let answer = match planner_api::call(&store, cmd, &parsed["args"]) {
            Ok(value) => json!({ "ok": value }),
            Err(message) => json!({ "error": message }),
        };
        let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap();
        let _ = request.respond(tiny_http::Response::from_string(answer.to_string()).with_header(header));
    }
}

/// Sample data shaped like the approved mockup, placed around today.
fn seed(store: &openboard_core::ProjectStore) {
    let call = |cmd: &str, args: Value| planner_api::call(store, cmd, &args).unwrap_or_else(|e| panic!("{cmd}: {e}"));
    if !call("overview", json!({}))["spaces"].as_array().unwrap().is_empty() {
        return;
    }
    let today = std::env::var("PLANNER_TODAY").expect("PLANNER_TODAY=YYYY-MM-DD for --seed");
    let day = |offset: i64| {
        let d = openboard_core::planner::dates::parse(&today).unwrap();
        let w = openboard_core::planner::dates::to_working(d) + offset;
        openboard_core::planner::dates::format(openboard_core::planner::dates::from_working(w))
    };
    let nimbus = call("createSpace", json!({"name": "Nimbus", "emoji": "🚀"}));
    let freelance = call("createSpace", json!({"name": "Freelance", "emoji": "💼"}));
    let personal = call("createSpace", json!({"name": "Personal", "emoji": "🏡"}));
    let launch = call(
        "createProject",
        json!({"spaceId": nimbus["id"], "name": "v2.0 launch", "emoji": "📦", "goal": "Ship v2.0 to beta users"}),
    );
    call("createProject", json!({"spaceId": nimbus["id"], "name": "Mobile beta", "emoji": "📱", "withPhases": false}));
    let phases: Vec<Value> = call("overview", json!({}))["phases"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["projectId"] == launch["id"])
        .cloned()
        .collect();
    let add = |title: &str, phase: usize, start: i64, days: i64, extra: Value| {
        let mut task = json!({"title": title, "phaseId": phases[phase]["id"], "startDate": day(start), "estimateMinutes": days * 480});
        if let (Some(t), Some(e)) = (task.as_object_mut(), extra.as_object()) {
            t.extend(e.clone());
        }
        call("createTask", json!({ "task": task }))["task"]["id"].as_str().unwrap().to_string()
    };
    let d1 = add("Interview 5 beta users", 0, -7, 3, json!({"status": "done"}));
    let d2 = add("Synthesize findings", 0, -4, 2, json!({"status": "done"}));
    let g1 = add("Write PRD", 1, 0, 2, json!({"status": "doing", "priority": "high"}));
    let g2 = add("Wireframes", 1, 2, 3, json!({"deadline": day(5), "deadlineFlagged": true}));
    let g3 = add("Visual design", 1, 5, 3, json!({}));
    let b1 = add("Sync API", 2, 2, 5, json!({"priority": "high"}));
    let b2 = add("Onboarding flow", 2, 8, 4, json!({"status": "backlog"}));
    let q1 = add("Beta test round", 3, 12, 2, json!({}));
    let m1 = add("Beta ships", 4, 14, 0, json!({"milestone": true, "deadline": day(14), "deadlineFlagged": true}));
    for (before, after) in
        [(&d1, &d2), (&d2, &g1), (&g1, &g2), (&g2, &g3), (&g1, &b1), (&g3, &b2), (&b1, &q1), (&b2, &q1), (&q1, &m1)]
    {
        call("addDependency", json!({"before": before, "after": after}));
    }
    for (title, done) in [("Problem and goals", true), ("User stories", true), ("Success metrics", false)] {
        let sub = call("createTask", json!({"task": {"title": title, "parentId": g1}}));
        if done {
            call("setDone", json!({"id": sub["task"]["id"], "done": true}));
        }
    }
    call(
        "createTask",
        json!({"task": {"title": "Renew nimbus.app domain", "spaceId": nimbus["id"], "deadline": day(-1), "estimateMinutes": 15}}),
    );
    call(
        "createTask",
        json!({"task": {"title": "Send December invoice", "spaceId": freelance["id"], "startDate": day(0), "estimateMinutes": 30}}),
    );
    call(
        "createTask",
        json!({"task": {"title": "Acme proposal", "spaceId": freelance["id"], "startDate": day(1), "estimateMinutes": 480, "deadline": day(2), "deadlineFlagged": true}}),
    );
    call(
        "createTask",
        json!({"task": {"title": "Book dentist appointment", "spaceId": personal["id"], "startDate": day(0), "estimateMinutes": 15}}),
    );
}
