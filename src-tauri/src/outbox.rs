use crate::db;
use crate::models::OUTBOX_MAX_ATTEMPTS;
use crate::server::{notify_status_changed, ServerRuntime};
use std::time::Duration;
use tokio::sync::Notify;

const DRAIN_TICK_SECS: u64 = 2;

pub fn wake(notify: &Notify) {
    notify.notify_one();
}

pub async fn run_outbox_worker(runtime: ServerRuntime, notify: std::sync::Arc<Notify>) {
    runtime
        .logger
        .info("Outbox worker started", None);

    loop {
        tokio::select! {
            _ = notify.notified() => {}
            _ = tokio::time::sleep(Duration::from_secs(DRAIN_TICK_SECS)) => {}
        }
        drain_once(&runtime);
    }
}

fn drain_once(runtime: &ServerRuntime) {
    let connected = match db::get_connected_device_count(&runtime.db) {
        Ok(n) => n,
        Err(err) => {
            runtime.logger.error(
                "Outbox: failed to count connected devices",
                Some(serde_json::json!({ "error": err })),
            );
            return;
        }
    };

    if connected == 0 {
        return;
    }

    let mut drained = 0u32;
    loop {
        let item = match db::claim_next_outbox_item(&runtime.db) {
            Ok(Some(item)) => item,
            Ok(None) => break,
            Err(err) => {
                runtime.logger.error(
                    "Outbox: claim failed",
                    Some(serde_json::json!({ "error": err })),
                );
                break;
            }
        };

        // Re-check clients after claim — may have dropped while we held the row.
        let still_connected = db::get_connected_device_count(&runtime.db).unwrap_or(0);
        if still_connected == 0 {
            let _ = db::release_outbox_item_no_clients(&runtime.db, &item.id);
            break;
        }

        let payload: serde_json::Value = match serde_json::from_str(&item.payload) {
            Ok(v) => v,
            Err(err) => {
                let _ = db::fail_outbox_item(
                    &runtime.db,
                    &item.id,
                    &format!("invalid payload JSON: {err}"),
                );
                continue;
            }
        };

        let event = item.event.clone();
        match runtime.io.emit(event.clone(), &payload) {
            Ok(_) => {
                if let Err(err) = db::complete_outbox_item(&runtime.db, &item.id, &item.entity_id) {
                    runtime.logger.error(
                        "Outbox: complete failed after emit",
                        Some(serde_json::json!({ "error": err, "id": item.id })),
                    );
                } else {
                    drained += 1;
                    runtime.logger.success(
                        format!("Outbox delivered ({event})"),
                        Some(serde_json::json!({
                            "entityId": item.entity_id,
                            "operationId": item.operation_id,
                        })),
                    );
                }
            }
            Err(err) => {
                let msg = err.to_string();
                let _ = db::fail_outbox_item(&runtime.db, &item.id, &msg);
                runtime.logger.warn(
                    "Outbox emit failed",
                    Some(serde_json::json!({
                        "id": item.id,
                        "error": msg,
                        "attemptsCap": OUTBOX_MAX_ATTEMPTS,
                    })),
                );
                // Stop this pass on transport failure; retry after backoff.
                break;
            }
        }
    }

    if drained > 0 {
        notify_status_changed(&runtime.app);
    }
}
