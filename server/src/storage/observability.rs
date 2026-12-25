//! Snapshot queue and database health with the application's existing permissions.
//! Sampling never reads manuscript bodies, prompts or other per-user content.
use sqlx::PgConnection;

/// Read current gauges even when the server has just restarted. PostgreSQL
/// owns queue membership. Do not infer a backlog by subtracting event counters.
pub(crate) async fn sample(db: &mut PgConnection) -> sqlx::Result<()> {
    let (queued, writing, proposals, deferred, oldest): (i64, i64, i64, i64, f64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE j.status='queued'),
           count(*) FILTER (WHERE j.status='writing'),
           count(*) FILTER (WHERE j.status='proposed'),
           count(*) FILTER (WHERE j.status='deferred'),
           coalesce(extract(epoch FROM now()-min(j.created_at) FILTER (WHERE j.status='queued')),0)::float8
         FROM swartz.textbook_jobs j JOIN swartz.textbooks b ON b.id=j.book_id
         JOIN swartz.projects p ON p.id=b.project_id
         WHERE p.deleted_at IS NULL AND j.status IN ('queued','writing','proposed','deferred')"
    ).fetch_one(&mut *db).await?;
    let (sessions, rollbacks, deadlocks, slow, blocked): (i32, i64, i64, i64, i64) = sqlx::query_as(
        "SELECT numbackends,xact_rollback,deadlocks,
            (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
                AND usename=current_user AND state='active' AND query_start<now()-interval '1 second'),
            (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
                AND usename=current_user AND wait_event_type='Lock')
         FROM pg_stat_database WHERE datname=current_database()"
    ).fetch_one(db).await?;
    for (state, count) in [
        ("queued", queued),
        ("writing", writing),
        ("proposed", proposals),
        ("deferred", deferred),
    ] {
        metrics::gauge!("swartz_textbook_jobs", "state"=>state).set(count as f64);
    }
    metrics::gauge!("swartz_textbook_oldest_queued_age_seconds").set(oldest);
    metrics::gauge!("swartz_db_sessions").set(sessions);
    metrics::gauge!("swartz_db_rollbacks_total").set(rollbacks as f64);
    metrics::gauge!("swartz_db_deadlocks_total").set(deadlocks as f64);
    metrics::gauge!("swartz_db_queries_over_one_second").set(slow as f64);
    metrics::gauge!("swartz_db_lock_waiters").set(blocked as f64);
    Ok(())
}
