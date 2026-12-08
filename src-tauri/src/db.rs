use crate::conflict::{resolve_conflict, ConflictWinner};
use crate::logger::Logger;
use crate::models::*;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;

pub type DbHandle = Arc<Mutex<Connection>>;

pub fn open_database(app_data_dir: &Path, logger: &Logger) -> Result<(DbHandle, PathBuf), String> {
    std::fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
    let db_path = app_data_dir.join("app.db");
    let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| e.to_string())?;

    create_tables(&conn)?;
    ensure_task_indexes(&conn)?;
    recover_stuck_outbox(&conn)?;
    purge_load_test_seed_data(&conn, logger)?;

    logger.info(
        "Database initialized",
        Some(serde_json::json!({ "path": db_path.display().to_string() })),
    );

    Ok((Arc::new(Mutex::new(conn)), db_path))
}

fn create_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS devices (
          id        TEXT PRIMARY KEY,
          name      TEXT NOT NULL,
          type      TEXT NOT NULL DEFAULT 'unknown',
          connected INTEGER NOT NULL DEFAULT 0,
          lastSeen  TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
          id          TEXT PRIMARY KEY,
          title       TEXT NOT NULL,
          description TEXT,
          completed   INTEGER NOT NULL DEFAULT 0,
          created_at  TEXT NOT NULL,
          updated_at  TEXT NOT NULL,
          version     INTEGER NOT NULL DEFAULT 1,
          device_id   TEXT NOT NULL,
          deleted_at  TEXT,
          is_synced   INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS sync_outbox (
          id              TEXT PRIMARY KEY,
          operation_id    TEXT NOT NULL UNIQUE,
          event           TEXT NOT NULL,
          entity_id       TEXT NOT NULL,
          payload         TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'pending',
          attempts        INTEGER NOT NULL DEFAULT 0,
          created_at      TEXT NOT NULL,
          last_attempt_at TEXT,
          last_error      TEXT,
          next_attempt_at TEXT
        );

        CREATE TABLE IF NOT EXISTS applied_operations (
          operation_id TEXT PRIMARY KEY,
          device_id    TEXT NOT NULL,
          task_id      TEXT NOT NULL,
          ack_json     TEXT NOT NULL,
          applied_at   TEXT NOT NULL
        );
        "#,
    )
    .map_err(|e| e.to_string())
}

fn ensure_task_indexes(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
        CREATE INDEX IF NOT EXISTS idx_tasks_list
          ON tasks(deleted_at, updated_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_tasks_sync
          ON tasks(updated_at ASC, id ASC);
        CREATE INDEX IF NOT EXISTS idx_sync_outbox_drain
          ON sync_outbox(status, next_attempt_at, created_at);
        CREATE INDEX IF NOT EXISTS idx_applied_operations_task
          ON applied_operations(task_id);
        "#,
    )
    .map_err(|e| e.to_string())
}

fn recover_stuck_outbox(conn: &Connection) -> Result<(), String> {
    conn.execute(
        "UPDATE sync_outbox SET status = 'pending' WHERE status = 'sending'",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn purge_load_test_seed_data(conn: &Connection, logger: &Logger) -> Result<(), String> {
    let deleted = conn
        .execute("DELETE FROM tasks WHERE id LIKE 'loadtest_%'", [])
        .map_err(|e| e.to_string())?;
    if deleted > 0 {
        logger.info(
            "Purged load-test seed tasks",
            Some(serde_json::json!({ "deleted": deleted })),
        );
    }
    Ok(())
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn map_task(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        title: row.get(1)?,
        description: row.get(2)?,
        completed: row.get::<_, i64>(3)? == 1,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        version: row.get(6)?,
        device_id: row.get(7)?,
        deleted_at: row.get(8)?,
    })
}

fn map_device(row: &rusqlite::Row<'_>) -> rusqlite::Result<Device> {
    Ok(Device {
        id: row.get(0)?,
        name: row.get(1)?,
        device_type: row.get(2)?,
        connected: row.get::<_, i64>(3)? == 1,
        last_seen: row.get(4)?,
    })
}

pub fn upsert_device(
    db: &DbHandle,
    id: &str,
    name: &str,
    device_type: &str,
    connected: bool,
    logger: &Logger,
) -> Result<Device, String> {
    let now = now_iso();
    let conn = db.lock();
    conn.execute(
        r#"
        INSERT INTO devices (id, name, type, connected, lastSeen)
        VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          connected = excluded.connected,
          lastSeen = excluded.lastSeen
        "#,
        params![id, name, device_type, if connected { 1 } else { 0 }, now],
    )
    .map_err(|e| e.to_string())?;

    logger.info(
        "DB write: upsert device",
        Some(serde_json::json!({ "id": id, "name": name })),
    );

    conn.query_row(
        "SELECT id, name, type, connected, lastSeen FROM devices WHERE id = ?1",
        params![id],
        map_device,
    )
    .map_err(|e| e.to_string())
}

pub fn set_device_disconnected(db: &DbHandle, id: &str, logger: &Logger) -> Result<(), String> {
    let conn = db.lock();
    conn.execute(
        "UPDATE devices SET connected = 0, lastSeen = ?1 WHERE id = ?2",
        params![now_iso(), id],
    )
    .map_err(|e| e.to_string())?;
    logger.info(
        "DB write: device disconnected",
        Some(serde_json::json!({ "id": id })),
    );
    Ok(())
}

pub fn get_all_devices(db: &DbHandle) -> Result<Vec<Device>, String> {
    let conn = db.lock();
    let mut stmt = conn
        .prepare("SELECT id, name, type, connected, lastSeen FROM devices ORDER BY lastSeen DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_device)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn get_connected_devices(db: &DbHandle) -> Result<Vec<Device>, String> {
    let conn = db.lock();
    let mut stmt = conn
        .prepare(
            "SELECT id, name, type, connected, lastSeen FROM devices WHERE connected = 1 ORDER BY lastSeen DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_device)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

fn get_task_by_id(conn: &Connection, id: &str) -> Result<Option<Task>, String> {
    conn.query_row(
        "SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at FROM tasks WHERE id = ?1",
        params![id],
        map_task,
    )
    .optional()
    .map_err(|e| e.to_string())
}

fn insert_task(conn: &Connection, task: &Task, synced: bool) -> Result<(), String> {
    conn.execute(
        r#"
        INSERT INTO tasks (id, title, description, completed, created_at, updated_at, version, device_id, deleted_at, is_synced)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        "#,
        params![
            task.id,
            task.title,
            task.description,
            if task.completed { 1 } else { 0 },
            task.created_at,
            task.updated_at,
            task.version,
            task.device_id,
            task.deleted_at,
            if synced { 1 } else { 0 },
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn replace_task(conn: &Connection, task: &Task, synced: bool) -> Result<(), String> {
    conn.execute(
        r#"
        UPDATE tasks SET
          title = ?2,
          description = ?3,
          completed = ?4,
          created_at = ?5,
          updated_at = ?6,
          version = ?7,
          device_id = ?8,
          deleted_at = ?9,
          is_synced = ?10
        WHERE id = ?1
        "#,
        params![
            task.id,
            task.title,
            task.description,
            if task.completed { 1 } else { 0 },
            task.created_at,
            task.updated_at,
            task.version,
            task.device_id,
            task.deleted_at,
            if synced { 1 } else { 0 },
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[allow(dead_code)]
pub fn upsert_task_from_remote(
    db: &DbHandle,
    incoming: Task,
    logger: &Logger,
) -> Result<UpsertResult, String> {
    let conn = db.lock();
    let existing = get_task_by_id(&conn, &incoming.id)?;
    if existing.is_none() {
        insert_task(&conn, &incoming, true)?;
        logger.info(
            "DB write: insert remote task",
            Some(serde_json::json!({ "id": incoming.id })),
        );
        return Ok(UpsertResult {
            task: incoming,
            applied: true,
            conflict: false,
        });
    }

    let local = existing.unwrap();
    if resolve_conflict(&local, &incoming) == ConflictWinner::Remote {
        replace_task(&conn, &incoming, true)?;
        logger.info(
            "DB write: apply remote task",
            Some(serde_json::json!({ "id": incoming.id, "version": incoming.version })),
        );
        return Ok(UpsertResult {
            task: incoming,
            applied: true,
            conflict: false,
        });
    }

    Ok(UpsertResult {
        task: local,
        applied: false,
        conflict: true,
    })
}

fn enqueue_outbox_conn(
    conn: &Connection,
    event: &str,
    entity_id: &str,
    task: &Task,
) -> Result<String, String> {
    let id = Uuid::new_v4().to_string();
    let operation_id = Uuid::new_v4().to_string();
    let payload = serde_json::to_string(task).map_err(|e| e.to_string())?;
    let created_at = now_iso();
    conn.execute(
        r#"
        INSERT INTO sync_outbox (
          id, operation_id, event, entity_id, payload, status, attempts,
          created_at, last_attempt_at, last_error, next_attempt_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, ?6, NULL, NULL, NULL)
        "#,
        params![id, operation_id, event, entity_id, payload, created_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

/// Collapse pending outbox rows for the same entity so only the latest
/// broadcast payload remains (mirrors RN sync_queue collapse).
fn collapse_outbox_for_entity(conn: &Connection, entity_id: &str, event: &str, task: &Task) -> Result<(), String> {
    let existing: Option<(String, String)> = conn
        .query_row(
            r#"
            SELECT id, event FROM sync_outbox
            WHERE entity_id = ?1 AND status IN ('pending', 'failed')
            ORDER BY created_at ASC LIMIT 1
            "#,
            params![entity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if let Some((id, prev_event)) = existing {
        let final_event = if prev_event == "task:created" && event == "task:updated" {
            "task:created"
        } else {
            event
        };
        if prev_event == "task:created" && event == "task:deleted" {
            conn.execute("DELETE FROM sync_outbox WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            return Ok(());
        }
        let payload = serde_json::to_string(task).map_err(|e| e.to_string())?;
        conn.execute(
            r#"
            UPDATE sync_outbox
            SET event = ?2, payload = ?3, status = 'pending', attempts = 0,
                last_error = NULL, next_attempt_at = NULL
            WHERE id = ?1
            "#,
            params![id, final_event, payload],
        )
        .map_err(|e| e.to_string())?;
        return Ok(());
    }

    enqueue_outbox_conn(conn, event, entity_id, task)?;
    Ok(())
}

pub fn create_task(
    db: &DbHandle,
    title: String,
    description: Option<String>,
    logger: &Logger,
) -> Result<Task, String> {
    let now = now_iso();
    let task = Task {
        id: Uuid::new_v4().to_string(),
        title,
        description,
        completed: false,
        created_at: now.clone(),
        updated_at: now,
        version: 1,
        device_id: DESKTOP_DEVICE_ID.to_string(),
        deleted_at: None,
    };
    {
        let mut conn = db.lock();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        insert_task(&tx, &task, false)?;
        collapse_outbox_for_entity(&tx, &task.id, "task:created", &task)?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    logger.info(
        "DB write: create task",
        Some(serde_json::json!({ "id": task.id, "title": task.title, "device_id": task.device_id })),
    );
    Ok(task)
}

pub fn update_task(
    db: &DbHandle,
    id: &str,
    title: Option<String>,
    description: Option<Option<String>>,
    completed: Option<bool>,
    logger: &Logger,
) -> Result<Option<Task>, String> {
    let mut conn = db.lock();
    let existing = match get_task_by_id(&conn, id)? {
        Some(t) if t.deleted_at.is_none() => t,
        _ => return Ok(None),
    };

    let now = now_iso();
    let task = Task {
        id: existing.id.clone(),
        title: title.unwrap_or(existing.title),
        description: match description {
            Some(d) => d,
            None => existing.description,
        },
        completed: completed.unwrap_or(existing.completed),
        created_at: existing.created_at,
        updated_at: now,
        version: existing.version + 1,
        device_id: DESKTOP_DEVICE_ID.to_string(),
        deleted_at: None,
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    replace_task(&tx, &task, false)?;
    collapse_outbox_for_entity(&tx, &task.id, "task:updated", &task)?;
    tx.commit().map_err(|e| e.to_string())?;
    logger.info(
        "DB write: update task",
        Some(serde_json::json!({ "id": id, "title": task.title, "device_id": task.device_id })),
    );
    Ok(Some(task))
}

pub fn delete_task(db: &DbHandle, id: &str, logger: &Logger) -> Result<Option<Task>, String> {
    let mut conn = db.lock();
    let existing = match get_task_by_id(&conn, id)? {
        Some(t) if t.deleted_at.is_none() => t,
        _ => return Ok(None),
    };
    let now = now_iso();
    let task = Task {
        updated_at: now.clone(),
        version: existing.version + 1,
        device_id: DESKTOP_DEVICE_ID.to_string(),
        deleted_at: Some(now),
        ..existing
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    replace_task(&tx, &task, false)?;
    collapse_outbox_for_entity(&tx, &task.id, "task:deleted", &task)?;
    tx.commit().map_err(|e| e.to_string())?;
    logger.info(
        "DB write: tombstone task",
        Some(serde_json::json!({ "id": id })),
    );
    Ok(Some(task))
}

pub fn get_task_counts(db: &DbHandle) -> Result<(i64, i64, i64), String> {
    let conn = db.lock();
    conn.query_row(
        r#"
        SELECT
          COUNT(*) AS totalCount,
          COALESCE(SUM(CASE WHEN completed = 0 THEN 1 ELSE 0 END), 0) AS pendingCount,
          COALESCE(SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END), 0) AS completedCount
        FROM tasks WHERE deleted_at IS NULL
        "#,
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .map_err(|e| e.to_string())
}

pub fn get_tasks_page(db: &DbHandle, query: TaskListQuery) -> Result<TaskListPage, String> {
    let limit = query
        .limit
        .unwrap_or(UI_TASK_PAGE_SIZE)
        .clamp(1, 500);
    let filter = query.filter.unwrap_or_else(|| "all".to_string());
    let filter_sql = match filter.as_str() {
        "pending" => "AND completed = 0",
        "completed" => "AND completed = 1",
        _ => "",
    };
    let (total_count, pending_count, completed_count) = get_task_counts(db)?;
    let conn = db.lock();

    let mut rows = Vec::new();
    if let Some(cursor) = query.cursor {
        let sql = format!(
            r#"
            SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at
            FROM tasks
            WHERE deleted_at IS NULL {filter_sql}
              AND (updated_at < ?1 OR (updated_at = ?1 AND id < ?2))
            ORDER BY updated_at DESC, id DESC
            LIMIT ?3
            "#
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map(params![cursor.updated_at, cursor.id, limit + 1], map_task)
            .map_err(|e| e.to_string())?;
        for row in mapped {
            rows.push(row.map_err(|e| e.to_string())?);
        }
    } else {
        let sql = format!(
            r#"
            SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at
            FROM tasks
            WHERE deleted_at IS NULL {filter_sql}
            ORDER BY updated_at DESC, id DESC
            LIMIT ?1
            "#
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map(params![limit + 1], map_task)
            .map_err(|e| e.to_string())?;
        for row in mapped {
            rows.push(row.map_err(|e| e.to_string())?);
        }
    }

    let has_more = rows.len() as i64 > limit;
    if has_more {
        rows.truncate(limit as usize);
    }
    let next_cursor = rows.last().map(|t| TaskCursor {
        updated_at: t.updated_at.clone(),
        id: t.id.clone(),
    });

    Ok(TaskListPage {
        tasks: rows,
        total_count,
        pending_count,
        completed_count,
        has_more,
        next_cursor,
        error: None,
    })
}

pub fn get_tasks_for_sync_page(
    db: &DbHandle,
    since: Option<&str>,
    cursor: Option<&TaskCursor>,
    limit: i64,
) -> Result<(Vec<Task>, bool, Option<TaskCursor>), String> {
    let page_size = limit.clamp(1, 1000);
    let conn = db.lock();
    let mut rows = Vec::new();

    match (cursor, since) {
        (Some(c), Some(s)) => {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at
                    FROM tasks
                    WHERE updated_at > ?1
                      AND (updated_at > ?2 OR (updated_at = ?2 AND id > ?3))
                    ORDER BY updated_at ASC, id ASC
                    LIMIT ?4
                    "#,
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map(params![s, c.updated_at, c.id, page_size + 1], map_task)
                .map_err(|e| e.to_string())?;
            for row in mapped {
                rows.push(row.map_err(|e| e.to_string())?);
            }
        }
        (Some(c), None) => {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at
                    FROM tasks
                    WHERE updated_at > ?1 OR (updated_at = ?1 AND id > ?2)
                    ORDER BY updated_at ASC, id ASC
                    LIMIT ?3
                    "#,
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map(params![c.updated_at, c.id, page_size + 1], map_task)
                .map_err(|e| e.to_string())?;
            for row in mapped {
                rows.push(row.map_err(|e| e.to_string())?);
            }
        }
        (None, Some(s)) => {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at
                    FROM tasks
                    WHERE updated_at > ?1
                    ORDER BY updated_at ASC, id ASC
                    LIMIT ?2
                    "#,
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map(params![s, page_size + 1], map_task)
                .map_err(|e| e.to_string())?;
            for row in mapped {
                rows.push(row.map_err(|e| e.to_string())?);
            }
        }
        (None, None) => {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT id, title, description, completed, created_at, updated_at, version, device_id, deleted_at
                    FROM tasks
                    ORDER BY updated_at ASC, id ASC
                    LIMIT ?1
                    "#,
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map(params![page_size + 1], map_task)
                .map_err(|e| e.to_string())?;
            for row in mapped {
                rows.push(row.map_err(|e| e.to_string())?);
            }
        }
    }

    let has_more = rows.len() as i64 > page_size;
    if has_more {
        rows.truncate(page_size as usize);
    }
    let next_cursor = rows.last().map(|t| TaskCursor {
        updated_at: t.updated_at.clone(),
        id: t.id.clone(),
    });
    Ok((rows, has_more, next_cursor))
}

pub fn get_pending_sync_count(db: &DbHandle) -> Result<i64, String> {
    let conn = db.lock();
    conn.query_row(
        "SELECT COUNT(*) FROM sync_outbox WHERE status IN ('pending', 'sending', 'failed')",
        [],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

#[allow(dead_code)]
pub fn mark_task_synced(db: &DbHandle, id: &str) -> Result<(), String> {
    let conn = db.lock();
    conn.execute("UPDATE tasks SET is_synced = 1 WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_connected_device_count(db: &DbHandle) -> Result<i64, String> {
    let conn = db.lock();
    conn.query_row(
        "SELECT COUNT(*) FROM devices WHERE connected = 1",
        [],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

fn map_outbox(row: &rusqlite::Row<'_>) -> rusqlite::Result<SyncOutboxItem> {
    Ok(SyncOutboxItem {
        id: row.get(0)?,
        operation_id: row.get(1)?,
        event: row.get(2)?,
        entity_id: row.get(3)?,
        payload: row.get(4)?,
        status: row.get(5)?,
        attempts: row.get(6)?,
        created_at: row.get(7)?,
        last_attempt_at: row.get(8)?,
        last_error: row.get(9)?,
        next_attempt_at: row.get(10)?,
    })
}

/// Claim the next due outbox row (pending/failed, under max attempts).
pub fn claim_next_outbox_item(db: &DbHandle) -> Result<Option<SyncOutboxItem>, String> {
    let mut conn = db.lock();
    let now = now_iso();
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    let item = tx
        .query_row(
            r#"
            SELECT id, operation_id, event, entity_id, payload, status, attempts,
                   created_at, last_attempt_at, last_error, next_attempt_at
            FROM sync_outbox
            WHERE status IN ('pending', 'failed')
              AND attempts < ?1
              AND (next_attempt_at IS NULL OR next_attempt_at <= ?2)
            ORDER BY created_at ASC
            LIMIT 1
            "#,
            params![OUTBOX_MAX_ATTEMPTS, now],
            map_outbox,
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let Some(item) = item else {
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(None);
    };

    tx.execute(
        "UPDATE sync_outbox SET status = 'sending', last_attempt_at = ?2 WHERE id = ?1",
        params![item.id, now],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Some(item))
}

pub fn complete_outbox_item(db: &DbHandle, item_id: &str, entity_id: &str) -> Result<(), String> {
    let mut conn = db.lock();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM sync_outbox WHERE id = ?1", params![item_id])
        .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE tasks SET is_synced = 1 WHERE id = ?1",
        params![entity_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn fail_outbox_item(db: &DbHandle, item_id: &str, error: &str) -> Result<(), String> {
    let conn = db.lock();
    let now = now_iso();
    let attempts: i64 = conn
        .query_row(
            "SELECT attempts FROM sync_outbox WHERE id = ?1",
            params![item_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let next_attempts = attempts + 1;
    let backoff_secs = (1i64 << next_attempts.min(6)).min(60);
    let next_at = (chrono::Utc::now() + chrono::Duration::seconds(backoff_secs))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

    conn.execute(
        r#"
        UPDATE sync_outbox
        SET status = 'failed', attempts = ?2, last_error = ?3,
            last_attempt_at = ?4, next_attempt_at = ?5
        WHERE id = ?1
        "#,
        params![item_id, next_attempts, error, now, next_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn release_outbox_item_no_clients(db: &DbHandle, item_id: &str) -> Result<(), String> {
    let conn = db.lock();
    conn.execute(
        "UPDATE sync_outbox SET status = 'pending' WHERE id = ?1 AND status = 'sending'",
        params![item_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_applied_operation_ack(
    db: &DbHandle,
    operation_id: &str,
) -> Result<Option<MutationAck>, String> {
    let conn = db.lock();
    let ack_json: Option<String> = conn
        .query_row(
            "SELECT ack_json FROM applied_operations WHERE operation_id = ?1",
            params![operation_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match ack_json {
        Some(json) => {
            let ack: MutationAck = serde_json::from_str(&json).map_err(|e| e.to_string())?;
            Ok(Some(ack))
        }
        None => Ok(None),
    }
}

/// Apply a remote mutation with operationId idempotency and enqueue a broadcast outbox row.
pub fn apply_remote_mutation(
    db: &DbHandle,
    payload: &TaskMutationPayload,
    broadcast_event: &str,
    logger: &Logger,
) -> Result<MutationAck, String> {
    if let Some(existing_ack) = get_applied_operation_ack(db, &payload.operation_id)? {
        return Ok(existing_ack);
    }

    let mut conn = db.lock();
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // Re-check inside the transaction for race safety.
    let existing_ack_json: Option<String> = tx
        .query_row(
            "SELECT ack_json FROM applied_operations WHERE operation_id = ?1",
            params![payload.operation_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(json) = existing_ack_json {
        let ack: MutationAck = serde_json::from_str(&json).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(ack);
    }

    let existing = get_task_by_id(&tx, &payload.task.id)?;
    let (result_task, applied, conflict) = if existing.is_none() {
        insert_task(&tx, &payload.task, true)?;
        (payload.task.clone(), true, false)
    } else {
        let local = existing.unwrap();
        if resolve_conflict(&local, &payload.task) == ConflictWinner::Remote {
            replace_task(&tx, &payload.task, true)?;
            (payload.task.clone(), true, false)
        } else {
            (local, false, true)
        }
    };

    let ack = MutationAck {
        operation_id: payload.operation_id.clone(),
        success: true,
        conflict: if conflict { Some(true) } else { None },
        resolved_task: if conflict {
            Some(result_task.clone())
        } else {
            None
        },
        error: None,
    };
    let ack_json = serde_json::to_string(&ack).map_err(|e| e.to_string())?;
    tx.execute(
        r#"
        INSERT INTO applied_operations (operation_id, device_id, task_id, ack_json, applied_at)
        VALUES (?1, ?2, ?3, ?4, ?5)
        "#,
        params![
            payload.operation_id,
            payload.device_id,
            result_task.id,
            ack_json,
            now_iso()
        ],
    )
    .map_err(|e| e.to_string())?;

    if applied {
        collapse_outbox_for_entity(&tx, &result_task.id, broadcast_event, &result_task)?;
        logger.info(
            "DB write: apply remote mutation + outbox",
            Some(serde_json::json!({
                "id": result_task.id,
                "operationId": payload.operation_id,
                "event": broadcast_event,
            })),
        );
    } else if conflict {
        logger.info(
            "Task mutation conflict — host version kept",
            Some(serde_json::json!({ "id": payload.task.id })),
        );
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(ack)
}
