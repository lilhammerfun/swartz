//! Daily activity from current project content and time estimates from recorded intervals.
//! Immutable boundaries let reads freeze idle stretches without a timer or writes on page views.
use super::learning;
use crate::models::{Error, Result};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::BTreeMap;
use uuid::Uuid;

/// A rolling year of project activity, including today even for an empty project.
#[derive(Serialize, Deserialize)]
pub(crate) struct Activity {
    /// First UTC day, inclusive.
    start: NaiveDate,
    /// Last UTC day, inclusive.
    end: NaiveDate,
    /// Only dates with activity, in chronological order.
    days: Vec<ActivityDay>,
}

/// Counts for one day using the same UTC boundaries as study-time estimates.
#[derive(Serialize, Deserialize, sqlx::FromRow)]
struct ActivityDay {
    /// Creation date, independent of the database session time zone.
    date: NaiveDate,
    /// Learner prompts across main and related conversations. Retries reuse the prompt.
    questions: i64,
    /// Historical note creations attributed to this project before the account Library.
    notes: i64,
}

/// Attribute prompts to the current root project so moves and deletions match the workspace.
/// Neither opening the calendar nor editing an existing note records an event.
pub(crate) async fn activity(
    pool: &PgPool,
    cache: Option<&redis::aio::ConnectionManager>,
    user: Uuid,
    project: Uuid,
) -> Result<Activity> {
    let mut tx = pool.begin().await?;
    super::projects::destination(&mut tx, user, project).await?;
    let until = midnight_after(Utc::now());
    let since = until - chrono::Duration::days(365);
    // The calendar is a short-lived aggregate. Ownership and UTC boundaries
    // are always current, and neither study intervals nor notes use these counts.
    let key = format!("swartz:v1:activity:{user}:{project}:{}", until.date_naive());
    if let Some(c) = cache
        && let Some(activity) = crate::clients::cache::get(c, "activity", &key).await
    {
        tx.commit().await?;
        return Ok(activity);
    }
    let start = std::time::Instant::now();
    let days = sqlx::query_as(
        "SELECT (created_at AT TIME ZONE 'UTC')::date AS date,
                count(*) FILTER (WHERE question) AS questions,
                count(*) FILTER (WHERE NOT question) AS notes
         FROM (
             SELECT m.created_at, true AS question
             FROM swartz.threads root
             JOIN swartz.threads t ON t.root_thread_id=root.id
             JOIN swartz.messages m ON m.thread_id=t.id
             WHERE root.owner_id=$1 AND root.project_id=$2
               AND root.deleted_at IS NULL AND t.deleted_at IS NULL AND m.kind='user'
             UNION ALL
             SELECT created_at, false FROM swartz.notes
             WHERE owner_id=$1 AND project_id=$2 AND deleted_at IS NULL
         ) events
         WHERE created_at >= $3 AND created_at < $4
         GROUP BY 1 ORDER BY 1",
    )
    .bind(user)
    .bind(project)
    .bind(since)
    .bind(until)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let activity = Activity {
        start: since.date_naive(),
        end: until.date_naive().pred_opt().unwrap(),
        days,
    };
    if let Some(c) = cache {
        metrics::histogram!("swartz_cache_origin_seconds","cache"=>"activity")
            .record(start.elapsed());
        crate::clients::cache::set(c, "activity", &key, &activity, 15).await;
    }
    Ok(activity)
}

/// Positive project preferences. Existing days keep their original budget.
#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Settings {
    /// Estimated effort for one learning day, in minutes.
    daily_minutes: i32,
    /// Elapsed 24-hour intervals before the open gap is discarded.
    pause_days: i32,
}

/// An immutable timing boundary, ordered by database timestamp then insertion ID.
#[derive(sqlx::FromRow)]
struct Event {
    /// UTC timestamp assigned when the business operation is recorded.
    occurred_at: DateTime<Utc>,
    /// Only talk opens an interval. Settings and focus changes never resume it.
    kind: String,
    /// A focus event may deliberately select no node.
    focus_id: Option<Uuid>,
    /// Populated together with pause_days on a settings change.
    daily_minutes: Option<i32>,
    /// New idle threshold in days, never applied to closed intervals.
    pause_days: Option<i32>,
}

/// Estimate for the project and all its subjects, including previously removed ones.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Estimate {
    /// Current preferences for future study.
    settings: Settings,
    /// False before any conversation and after either type of pause.
    active: bool,
    /// Total estimated minutes including time without a selected focus.
    minutes: f64,
    /// Per-subject shares of the same daily budgets.
    nodes: BTreeMap<Uuid, f64>,
}

/// One day's active duration and weighted budget contributions across all sessions.
#[derive(Default)]
struct Day {
    /// Total active milliseconds, including unassigned portions.
    duration: f64,
    /// Budget minutes multiplied by milliseconds at each selection.
    weights: BTreeMap<Option<Uuid>, f64>,
}

/// The next learning day starts at midnight UTC, independent of the database session zone.
fn midnight_after(at: DateTime<Utc>) -> DateTime<Utc> {
    at.date_naive()
        .succ_opt()
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
}

/// Keep the gap after the latest conversation provisional until another talk or explicit pause.
/// On expiry discard every portion after the last conversation day, even across focus switches.
fn estimate(events: Vec<Event>, now: DateTime<Utc>) -> Estimate {
    let mut settings = Settings {
        daily_minutes: 60,
        pause_days: 3,
    };
    let mut focus = None;
    let mut last: Option<DateTime<Utc>> = None;
    let mut pending = Vec::new();
    let mut days: BTreeMap<NaiveDate, Day> = BTreeMap::new();
    for event in events.into_iter().chain(std::iter::once(Event {
        occurred_at: now,
        kind: "read".into(),
        focus_id: None,
        daily_minutes: None,
        pause_days: None,
    })) {
        let at = event.occurred_at;
        if let Some(talk) = last {
            let expired = at - talk > chrono::Duration::days(i64::from(settings.pause_days));
            if expired || matches!(event.kind.as_str(), "talk" | "pause" | "read") {
                let mut end = if expired { midnight_after(talk) } else { at };
                // Walk backwards so the next boundary supplies each segment's exclusive end.
                for (mut start, node, budget) in pending.drain(..).rev() {
                    let from = start;
                    while start < end {
                        let until = midnight_after(start).min(end);
                        let day = days.entry(start.date_naive()).or_default();
                        let duration = (until - start).num_microseconds().unwrap() as f64 / 1000.0;
                        day.duration += duration;
                        *day.weights.entry(node).or_default() += duration * f64::from(budget);
                        start = until;
                    }
                    end = end.min(from);
                }
                if expired {
                    last = None;
                }
            }
        }
        match event.kind.as_str() {
            "talk" => last = Some(at),
            "pause" => last = None,
            "focus" => focus = event.focus_id,
            "settings" => {
                settings = Settings {
                    daily_minutes: event.daily_minutes.unwrap(),
                    pause_days: event.pause_days.unwrap(),
                }
            }
            _ => {}
        }
        if last.is_some() {
            pending.push((at, focus, settings.daily_minutes));
        }
    }
    let mut result = Estimate {
        settings,
        active: last.is_some(),
        minutes: 0.,
        nodes: BTreeMap::new(),
    };
    for day in days.values().filter(|day| day.duration > 0.) {
        for (node, weight) in &day.weights {
            let minutes = weight / day.duration;
            result.minutes += minutes;
            if let Some(id) = node {
                *result.nodes.entry(*id).or_default() += minutes;
            }
        }
    }
    result
}

/// Record a new message or an actual answer to a live question in the chat's current project.
/// Retry admission, approval controls and passive reads never call this operation.
pub(crate) async fn talk(db: &mut sqlx::PgConnection, thread: Uuid) -> Result<()> {
    sqlx::query(
        "INSERT INTO swartz.study_events(project_id,kind)
         SELECT root.project_id,'talk' FROM swartz.threads t JOIN swartz.threads root ON root.id=t.root_thread_id
         WHERE t.id=$1 AND t.deleted_at IS NULL AND root.deleted_at IS NULL",
    )
    .bind(thread)
    .execute(db)
    .await?;
    Ok(())
}

/// Inspect the estimate without recording activity or extending the last exchange.
pub(crate) async fn read(pool: &PgPool, user: Uuid, project: Uuid) -> Result<Estimate> {
    let mut tx = pool.begin().await?;
    super::projects::destination(&mut tx, user, project).await?;
    let events = sqlx::query_as(
        "SELECT occurred_at,kind,focus_id,daily_minutes,pause_days FROM swartz.study_events
        WHERE project_id=$1 ORDER BY occurred_at,id",
    )
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(estimate(events, Utc::now()))
}

/// Record a preference change or explicit pause without clearing focus.
pub(crate) async fn change(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    settings: Option<Settings>,
) -> Result<()> {
    if settings.is_some_and(|s| s.daily_minutes <= 0 || s.pause_days <= 0) {
        return Err(Error::Invalid("invalid_study_settings"));
    }
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    sqlx::query("INSERT INTO swartz.study_events(project_id,kind,daily_minutes,pause_days) VALUES($1,$2,$3,$4)")
        .bind(project).bind(if settings.is_some(){"settings"}else{"pause"})
        .bind(settings.map(|s|s.daily_minutes)).bind(settings.map(|s|s.pause_days)).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    //! Deterministic UTC boundaries for idle cutoffs, manual pauses and proportional allocation.
    use super::*;
    use chrono::Duration;

    /// Use whole hours from the Unix epoch to expose day boundaries.
    fn at(hour: i64) -> DateTime<Utc> {
        DateTime::UNIX_EPOCH + Duration::hours(hour)
    }

    /// Construct a timing boundary using production defaults unless a setting changes.
    fn event(hour: i64, kind: &str, id: Option<Uuid>) -> Event {
        Event {
            occurred_at: at(hour),
            kind: kind.into(),
            focus_id: id,
            daily_minutes: None,
            pause_days: None,
        }
    }

    /// At the exact threshold the short gap still counts. After it no grace days remain.
    #[test]
    fn idle_boundary() {
        let talk = || event(8, "talk", None);
        assert_eq!(estimate(vec![talk()], at(80)).minutes, 240.);
        let frozen = estimate(vec![talk()], at(80) + Duration::microseconds(1));
        assert!(!frozen.active);
        assert_eq!(frozen.minutes, 60.);
        assert_eq!(
            estimate(vec![talk(), event(120, "talk", None)], at(128)).minutes,
            120.
        );
        assert_eq!(
            estimate(vec![talk(), event(50, "talk", None)], at(51)).minutes,
            180.
        );
    }

    /// A focus change while paused does not resume the clock. Multiple sessions share one budget.
    #[test]
    fn daily_shares() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let events = vec![
            event(1, "focus", Some(a)),
            event(2, "talk", None),
            event(5, "focus", Some(b)),
            event(6, "pause", None),
            event(9, "focus", Some(a)),
        ];
        let result = estimate(events, at(200));
        assert!(!result.active);
        assert_eq!(result.nodes[&a], 45.);
        assert_eq!(result.nodes[&b], 15.);
        let same = estimate(
            vec![
                event(1, "talk", None),
                event(4, "pause", None),
                event(5, "talk", None),
            ],
            at(8),
        );
        assert_eq!(same.minutes, 60.);
    }

    /// Changing preferences after expiry cannot revive old days or reprice them.
    #[test]
    fn future_settings() {
        let settings = Event {
            daily_minutes: Some(90),
            pause_days: Some(10),
            ..event(100, "settings", None)
        };
        let result = estimate(
            vec![event(1, "talk", None), settings, event(121, "talk", None)],
            at(122),
        );
        assert_eq!(result.minutes, 150.);
    }

    /// Switching focus during a gap cannot preserve idle days once the threshold is exceeded.
    #[test]
    fn discard_provisional_focus_time() {
        let first = Uuid::new_v4();
        let next = Uuid::new_v4();
        let events = vec![
            event(0, "focus", Some(first)),
            event(1, "talk", None),
            event(32, "focus", Some(next)),
            event(100, "talk", None),
        ];
        let estimate = estimate(events, at(102));
        assert_eq!(estimate.nodes[&first], 60.);
        assert_eq!(estimate.nodes[&next], 60.);
    }
}
