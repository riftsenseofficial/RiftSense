use super::*;
use chrono::TimeZone;

fn time(seconds: i64) -> DateTime<Utc> {
    Utc.timestamp_opt(1_800_000_000 + seconds, 0).unwrap()
}

fn flow(phase: Phase, game_id: u64) -> Option<Snapshot> {
    Some(Snapshot {
        phase,
        game_id: Some(game_id),
        draft: None,
    })
}

fn running(elapsed_seconds: u32) -> Feed {
    Feed::Running(LiveMatch::for_test(elapsed_seconds))
}

#[test]
fn mode_keeps_test_lab_isolated_and_returns_to_the_current_client() {
    let mut tracker = Tracker::default();
    assert_eq!(Mode::resolve(false, &tracker.activity), Mode::Standby);
    assert_eq!(Mode::resolve(true, &tracker.activity), Mode::TestLab);
    tracker.observe(flow(Phase::ChampSelect, 42), Feed::Unavailable, time(0));
    assert!(matches!(tracker.activity, Activity::Draft { .. }));
    assert_eq!(Mode::resolve(false, &tracker.activity), Mode::LiveClient);
    tracker.observe(flow(Phase::InProgress, 42), running(90), time(100));
    assert!(matches!(
        tracker.activity,
        Activity::Match { data: Some(_) }
    ));
    assert_eq!(Mode::resolve(true, &tracker.activity), Mode::TestLab);
    assert_eq!(Mode::resolve(false, &tracker.activity), Mode::LiveClient);
    tracker.observe(flow(Phase::EndOfGame, 42), Feed::Unavailable, time(105));
    assert_eq!(Mode::resolve(false, &tracker.activity), Mode::Standby);
    assert_eq!(tracker.pending[0].key(), "riot-match-42");
    assert_eq!(tracker.pending[0].duration, 90);
    assert_eq!(tracker.pending[0].started_at, time(10));
}

#[test]
fn loss_of_transport_and_canceled_draft_do_not_write_history() {
    let mut tracker = Tracker::default();
    tracker.observe(flow(Phase::ChampSelect, 20), Feed::Unavailable, time(0));
    tracker.observe(None, Feed::Unavailable, time(1));
    assert_eq!(tracker.activity, Activity::Idle);
    assert!(tracker.pending.is_empty());

    tracker.observe(flow(Phase::InProgress, 42), running(120), time(200));
    tracker.observe(None, Feed::Unavailable, time(205));
    assert!(tracker.pending.is_empty());
    tracker.observe(flow(Phase::Reconnect, 42), Feed::Unavailable, time(210));
    assert!(matches!(tracker.activity, Activity::Match { data: None }));
    tracker.observe(flow(Phase::InProgress, 42), Feed::Finished(140), time(220));
    tracker.observe(flow(Phase::EndOfGame, 42), Feed::Finished(140), time(221));
    tracker.observe(flow(Phase::InProgress, 42), running(141), time(222));
    assert_eq!(tracker.activity, Activity::Idle);
    assert_eq!(tracker.pending.len(), 1);
    assert_eq!(tracker.pending[0].duration, 140);
}

#[test]
fn standalone_feed_requires_a_running_sample_and_explicit_end() {
    let mut tracker = Tracker::default();
    tracker.observe(None, Feed::Finished(600), time(600));
    assert!(tracker.pending.is_empty());
    tracker.observe(None, running(60), time(670));
    tracker.observe(None, Feed::Unavailable, time(675));
    tracker.observe(None, Feed::Finished(180), time(790));
    assert_eq!(tracker.pending.len(), 1);
    assert_eq!(tracker.pending[0].started_at, time(610));
    assert_eq!(tracker.pending[0].duration, 180);
}

#[test]
fn prior_end_signals_do_not_end_a_new_lcu_match_or_record_a_failed_launch() {
    let mut tracker = Tracker::default();
    tracker.observe(flow(Phase::GameStart, 42), Feed::Unavailable, time(0));
    tracker.observe(flow(Phase::EndOfGame, 42), Feed::Unavailable, time(3));
    assert!(tracker.pending.is_empty());
    tracker.observe(flow(Phase::InProgress, 43), running(600), time(620));
    tracker.observe(flow(Phase::EndOfGame, 42), Feed::Unavailable, time(625));
    assert!(tracker.pending.is_empty());
    tracker.observe(flow(Phase::InProgress, 43), Feed::Finished(50), time(630));
    assert!(tracker.pending.is_empty());
    tracker.observe(flow(Phase::EndOfGame, 43), Feed::Finished(613), time(633));
    assert_eq!(tracker.pending[0].key(), "riot-match-43");
    assert_eq!(tracker.pending[0].duration, 613);
}

#[test]
fn champion_select_only_shows_lcu_draft_even_with_a_lingering_match_feed() {
    let mut tracker = Tracker::default();
    tracker.observe(flow(Phase::InProgress, 42), running(120), time(200));
    tracker.observe(flow(Phase::ChampSelect, 43), running(125), time(205));
    assert!(matches!(tracker.activity, Activity::Draft { .. }));
    assert!(tracker.pending.is_empty());
}

#[test]
fn a_missing_game_id_does_not_reopen_a_just_completed_match() {
    let mut tracker = Tracker::default();
    let lcu = || {
        Some(Snapshot {
            phase: Phase::InProgress,
            game_id: None,
            draft: None,
        })
    };
    tracker.observe(lcu(), running(120), time(200));
    tracker.observe(lcu(), Feed::Finished(125), time(205));
    assert!(matches!(tracker.activity, Activity::Idle));
    tracker.observe(lcu(), Feed::Unavailable, time(208));
    assert!(matches!(tracker.activity, Activity::Idle));
    tracker.observe(lcu(), Feed::Finished(125), time(210));
    assert_eq!(tracker.pending.len(), 1);
}
