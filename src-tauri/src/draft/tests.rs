use super::*;
use crate::db::Champion;

fn empty() -> [Option<String>; 5] {
    std::array::from_fn(|_| None)
}

fn board() -> Board {
    Board {
        blue_picks: empty(),
        red_picks: empty(),
        blue_bans: empty(),
        red_bans: empty(),
        accept_mirrors: false,
        side: Side::Blue,
        role: Role::Mid,
    }
}

fn entry(
    id: i64,
    champion: &str,
    role: &str,
    tier: &str,
    style: &str,
    preference: &str,
) -> ChampionEntry {
    ChampionEntry {
        id,
        champion: Champion {
            role: role.into(),
            champion: champion.into(),
            tier: tier.into(),
            style: style.into(),
            preference: preference.into(),
            notes: String::new(),
            matchup_notes: "Saved notes".into(),
        },
    }
}

#[test]
fn composition_estimates_exact_shares_and_reports_partial_catalog_coverage() {
    let mut picks = empty();
    picks[0] = Some("Garen".into());
    picks[1] = Some("unprofiled".into());
    picks[2] = Some("ahri".into());
    let result = composition(&picks);
    assert_eq!(result.revealed, 3);
    assert_eq!(result.profiled, 2);
    let damage = result.damage.unwrap();
    assert_eq!(damage.iter().sum::<u8>(), 100);
    assert_eq!(damage, [44, 34, 22]);
    assert_eq!((result.cc, result.engage, result.peel), (3, 1, 3));
    assert_eq!(composition(&empty()).damage, None);
}

#[test]
fn picks_account_for_the_revealed_matchup_and_show_the_saved_note() {
    let pool = [
        entry(1, "Ahri", "Mid", "S", "Blind Pick", "Pick"),
        entry(2, "Orianna", "Mid", "S", "Counter Pick", "Flex"),
    ];
    let first = review(board(), &pool).unwrap();
    assert_eq!(first.picks[0].champion, "Ahri");
    let mut revealed = board();
    revealed.red_picks[2] = Some("Syndra".into());
    let result = review(revealed, &pool).unwrap();
    assert_eq!(result.picks[0].champion, "Orianna");
    assert!(result.picks[0].reason.contains("Syndra"));
    assert_eq!(result.picks[0].matchup_notes, "Saved notes");
}

#[test]
fn respects_active_side_role_and_every_revealed_pick_and_ban() {
    let pool = [
        entry(1, "Ahri", "Mid", "S", "Blind Pick", "Pick"),
        entry(2, "Orianna", "Mid", "A", "Comfort", "Pick"),
        entry(3, "Viktor", "Mid", "A", "Comfort", "Pick"),
        entry(4, "Vi", "Jungle", "S", "Comfort", "Pick"),
        entry(5, "Nautilus", "Support", "S", "Comfort", "Ban"),
        entry(6, "Leona", "Support", "A", "Comfort", "Ban"),
        entry(7, "Karma", "Support", "B", "Comfort", "Ban"),
    ];
    let mut revealed = board();
    revealed.side = Side::Red;
    revealed.blue_picks[2] = Some("ahRI".into());
    revealed.blue_bans[0] = Some("viktor".into());
    revealed.red_bans[0] = Some("NAUTILUS".into());
    let result = review(revealed, &pool).unwrap();
    assert_eq!(
        result.picks.iter().map(|item| item.id).collect::<Vec<_>>(),
        [2]
    );
    assert_eq!(
        result.bans.iter().map(|item| item.id).collect::<Vec<_>>(),
        [6, 7]
    );
}

#[test]
fn recommends_damage_balance_and_builds_win_conditions_from_revealed_picks() {
    let pool = [
        entry(1, "Zed", "Mid", "A", "Comfort", "Pick"),
        entry(2, "Viktor", "Mid", "A", "Comfort", "Pick"),
    ];
    let mut revealed = board();
    revealed.blue_picks[0] = Some("Garen".into());
    revealed.blue_picks[1] = Some("Vi".into());
    revealed.blue_picks[3] = Some("Jinx".into());
    let result = review(revealed, &pool).unwrap();
    assert_eq!(result.picks[0].champion, "Viktor");
    assert!(result.picks[0].reason.contains("magic damage"));
    assert!(result.win_conditions[0].contains("Diversify damage"));
}

#[test]
fn excludes_occupied_slots_and_allows_both_sides_to_ban_the_same_champion() {
    let pool = [
        entry(1, "Orianna", "Mid", "S", "Comfort", "Pick"),
        entry(2, "Leona", "Support", "S", "Comfort", "Ban"),
    ];
    let mut revealed = board();
    revealed.blue_picks[2] = Some("Ahri".into());
    revealed.red_picks[4] = Some("Rell".into());
    revealed.blue_bans[0] = Some("Ashe".into());
    revealed.red_bans[0] = Some("Ashe".into());
    let result = review(revealed, &pool).unwrap();
    assert!(result.picks.is_empty() && result.bans.is_empty());
}

#[test]
fn rejects_duplicate_picks_and_banned_picks() {
    let mut revealed = board();
    revealed.blue_picks[2] = Some("Ahri".into());
    revealed.red_picks[2] = Some("ahri".into());
    assert!(review(revealed, &[]).is_err());
    let mut revealed = board();
    revealed.red_picks[2] = Some("Orianna".into());
    revealed.blue_bans[0] = Some("Orianna".into());
    assert!(review(revealed, &[]).is_err());
}

#[test]
fn observed_in_game_lineups_can_include_mirror_picks() {
    let mut revealed = board();
    revealed.accept_mirrors = true;
    revealed.blue_picks[2] = Some("Ahri".into());
    revealed.red_picks[2] = Some("Ahri".into());
    let result = review(revealed, &[]).unwrap();
    assert_eq!(result.blue, result.red);
}
