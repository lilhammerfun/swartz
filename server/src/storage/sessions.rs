//! Rig owns the transcript format, including attachments and host-only asides.
//! A store borrows the caller's transaction. It cannot acquire another connection
//! or commit independently of a run transition and its business writes.
use crate::models::{Error, Result};
use rig::{
    conversation::{Aside, Conversation},
    message::Message,
};
use rig_memory::{self as memory, AsyncStore, LogWriteError};
use sqlx::PgConnection;
use std::{io, sync::Arc};
use tokio::sync::Mutex;
use uuid::Uuid;

/// A thread-private namespace. Rig's async store methods take &self, while SQLx
/// requires exclusive access even for reads on a transaction connection.
struct SessionStore<'a> {
    /// Already authorized and locked by the conversation service.
    thread: Uuid,
    /// Only serializes access to this borrowed connection, never across runs.
    db: Mutex<&'a mut PgConnection>,
}

impl SessionStore<'_> {
    /// Missing files are distinct from inaccessible or damaged storage to Rig.
    async fn read(&self, name: &str, log: bool) -> io::Result<Vec<u8>> {
        if log {
            memory::check_log_name(name)?;
        } else {
            memory::check_name(name)?;
        }
        let (bytes,file): (Option<Vec<u8>>,Option<Uuid>)=sqlx::query_as(
            "SELECT bytes,file_id FROM swartz.session_objects WHERE thread_id=$1 AND is_log=$2 AND name=$3",
        )
        .bind(self.thread)
        .bind(log)
        .bind(name)
        .fetch_optional(&mut **self.db.lock().await)
        .await
        .map_err(io::Error::other)?
        .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
        match (bytes, file) {
            (Some(b), _) => Ok(b),
            (_, Some(id)) => crate::clients::files::read(id)
                .await
                .map_err(io::Error::other),
            _ => Err(io::ErrorKind::InvalidData.into()),
        }
    }

    /// Compare the byte count in the write itself, including the empty-log race.
    async fn write_log(
        &self,
        name: &str,
        len: u64,
        bytes: &[u8],
        append: bool,
    ) -> std::result::Result<(), LogWriteError> {
        memory::check_log_name(name)?;
        let len = i64::try_from(len).map_err(|_| LogWriteError::Changed)?;
        let query = if len == 0 {
            memory::check_new_log_name(name)?;
            sqlx::query(
                "INSERT INTO swartz.session_objects AS s(thread_id,is_log,name,bytes)
                 VALUES($1,true,$2,$3) ON CONFLICT(thread_id,is_log,name)
                 DO UPDATE SET bytes=excluded.bytes,file_id=NULL WHERE octet_length(s.bytes)=0",
            )
            .bind(self.thread)
            .bind(name)
            .bind(bytes)
        } else {
            sqlx::query(
                "UPDATE swartz.session_objects SET bytes=CASE WHEN $5 THEN bytes || $3 ELSE $3 END
                 WHERE thread_id=$1 AND is_log AND name=$2 AND octet_length(bytes)=$4",
            )
            .bind(self.thread)
            .bind(name)
            .bind(bytes)
            .bind(len)
            .bind(append)
        };
        let changed = query
            .execute(&mut **self.db.lock().await)
            .await
            .map_err(io::Error::other)?;
        if changed.rows_affected() != 1 {
            return Err(LogWriteError::Changed);
        }
        Ok(())
    }
}

impl AsyncStore for SessionStore<'_> {
    /// Read the native log without parsing it in SQL.
    async fn read_log_async(&self, name: &str) -> io::Result<Vec<u8>> {
        self.read(name, true).await
    }

    /// Append one Rig change set without overwriting a concurrent writer.
    async fn append_log_async(
        &self,
        name: &str,
        len: u64,
        bytes: &[u8],
    ) -> std::result::Result<(), LogWriteError> {
        self.write_log(name, len, bytes, true).await
    }

    /// Allow Rig to replace a log at the exact revision it read.
    async fn replace_log_async(
        &self,
        name: &str,
        len: u64,
        bytes: &[u8],
    ) -> std::result::Result<(), LogWriteError> {
        self.write_log(name, len, bytes, false).await
    }

    /// Resolve a blob only inside this thread.
    async fn read_file_async(&self, name: &str) -> io::Result<Vec<u8>> {
        self.read(name, false).await
    }

    /// A rollback also removes any new blobs referenced by the aborted append.
    async fn write_file_async(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        memory::check_name(name)?;
        sqlx::query("INSERT INTO swartz.session_objects(thread_id,is_log,name,bytes)
            VALUES($1,false,$2,$3) ON CONFLICT(thread_id,is_log,name) DO UPDATE SET bytes=excluded.bytes,file_id=NULL")
            .bind(self.thread).bind(name).bind(bytes)
            .execute(&mut **self.db.lock().await).await.map_err(io::Error::other)?;
        Ok(())
    }
}

/// Load an existing session or import its version-one messages on first use.
/// The thread lock covers both the legacy prefix and the first Rig save. New
/// message projections are never treated as a substitute for a missing log.
pub(crate) async fn load(db: &mut PgConnection, thread: Uuid) -> Result<Conversation> {
    let store = SessionStore {
        thread,
        db: Mutex::new(db),
    };
    let mut log = memory::load_async(&store, "chat")
        .await
        .map_err(anyhow::Error::from)?;
    if log.messages().is_empty() {
        let old: Vec<sqlx::types::Json<Message>> = sqlx::query_scalar(
            "SELECT native_message FROM swartz.messages WHERE thread_id=$1 AND protocol_version=1 ORDER BY seq",
        ).bind(thread).fetch_all(&mut **store.db.lock().await).await?;
        if !old.is_empty() {
            log.extend(old.into_iter().map(|m| m.0));
            memory::save_async(&store, "chat", &mut log)
                .await
                .map_err(anyhow::Error::from)?;
        }
    }
    Ok(log)
}

/// Return only complete exchanges, preserving user prompts even when the
/// associated generation failed. Open tool batches remain in the log for audit.
pub(crate) async fn history(
    db: &mut PgConnection,
    thread: Uuid,
    through: i64,
) -> Result<Vec<Arc<Message>>> {
    let log = load(db, thread).await?;
    // One flag per physical log position. Filtering rows here would shift every
    // message after an edit onto an unrelated Rig entry.
    let keep: Vec<bool> = sqlx::query_scalar(
        "SELECT m.replaced_by IS NULL AND (m.kind='user' OR r.status='succeeded') FROM swartz.messages m
         LEFT JOIN swartz.runs r ON r.id=m.run_id
         WHERE m.thread_id=$1 AND m.seq<=$2 ORDER BY m.seq",
    )
    .bind(thread)
    .bind(through)
    .fetch_all(db)
    .await?;
    if keep.len() > log.messages().len() {
        return Err(Error::Conflict("session_incomplete"));
    }
    Ok(log
        .messages()
        .iter()
        .zip(keep)
        .filter(|(_, keep)| *keep)
        .map(|(msg, _)| msg.clone())
        .collect())
}

/// Append accepted messages and an optional user action in the same transaction
/// as the corresponding projection rows. Asides never count as model messages.
pub(crate) async fn append(
    db: &mut PgConnection,
    thread: Uuid,
    next: i64,
    messages: &[Arc<Message>],
    aside: Option<Aside>,
) -> Result<()> {
    if messages.is_empty() && aside.is_none() {
        return Ok(());
    }
    let mut log = load(db, thread).await?;
    if log.messages().len() as i64 + 1 != next {
        return Err(Error::Conflict("session_incomplete"));
    }
    log.extend(messages.iter().cloned());
    if let Some(aside) = aside {
        let after = log.entries().next_back().map(|entry| entry.id);
        log.add_aside(aside.after(after));
    }
    let store = SessionStore {
        thread,
        db: Mutex::new(db),
    };
    memory::save_async(&store, "chat", &mut log)
        .await
        .map_err(anyhow::Error::from)?;
    Ok(())
}
