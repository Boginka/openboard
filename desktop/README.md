# Planner (desktop)

A calm planner for product work, built on OpenBoard's Rust core: Spaces, Projects, Phases and tasks
with estimates, dependencies that push later work back by themselves, a Timeline (Gantt), List,
Board, and a Today view for daily work and important deadlines. Windows first; Tauri, so the same
code can later run on macOS.

## What's where

- `../core/src/planner.rs`: the rules. Projects (`plan_project`), Phases (OpenBoard modules plus
  `plan_phase`), each task's plan (`plan_task`: Project, parent, start date, estimate, important
  deadline, milestone), the scheduler, the Today view, reminders and quick-add parsing. Tests are there.
- `api/`: every call the app makes, as `call(store, name, json)`, and `planner-devserver`, which
  serves the same calls over HTTP for working on the interface in a browser.
- `src-tauri/`: the app. One `api` command; the tray, the Ctrl+Shift+Space quick-add hotkey, deadline
  notifications (the day before at 9:00 and the morning of at 8:00), a daily JSON backup (14 kept, in
  `Backups` beside the store), and a reload when the `openboard` command changes the file.
- `src/`: the interface (Preact, TypeScript, plain CSS). `state.ts` holds the signals and actions;
  `components/` the screens. Light and dark follow Windows unless picked in the sidebar.

## Data

`%APPDATA%\app.planner.desktop\Planner.sqlite`, or `PLANNER_STORE`. It is an OpenBoard store, so the
`openboard` command and its MCP server work on it with `--store <path>`.

## Build and check

```
npm ci
npm run tauri dev                      # the app, with hot reload
npx tauri build --bundles nsis         # the Windows installer, in target/release/bundle/nsis
```

In a browser, without Tauri:

```
PLANNER_TODAY=2027-01-11 cargo run -p planner-api --features devserver --bin planner-devserver -- --seed
npm run dev                            # http://localhost:1420, calls go to the dev server
```

Checks: `npm run build` (type check and bundle), `cargo test -p planner-api --features devserver`,
`cargo clippy --all-targets --features planner-api/devserver -- -D warnings`, and `cargo test` in `core/`.
CI (`.github/workflows/desktop.yml`) runs them and uploads the Windows installer.
