use super::{parser::*, *};

#[test]
fn lockfile_accepts_https_loopback_credentials_shape_only() {
    let lockfile =
        parse_lockfile("LeagueClient:123:45555:example-test-password:https\r\n").unwrap();
    assert_eq!(lockfile.port, 45555);
    assert_eq!(lockfile.password, "example-test-password");
    assert!(parse_lockfile("LeagueClient:123:45555:example:http").is_none());
    assert!(parse_lockfile("LeagueClient:123:0:example:https").is_none());
    assert!(parse_lockfile("Browser:123:45555:example:https").is_none());
    assert!(parse_lockfile("LeagueClient:123:45555:example:https:extra").is_none());
}

#[test]
fn gameflow_keeps_only_phase_and_nonzero_game_identifier() {
    let flow: Gameflow = serde_json::from_str(
        r#"{
        "phase":"InProgress","gameData":{"gameId":4021,"teamOne":[{"summonerName":"discarded"}]}
    }"#,
    )
    .unwrap();
    let current = flow.snapshot();
    assert_eq!(current.phase, Phase::InProgress);
    assert_eq!(current.game_id, Some(4021));
    let flow: Gameflow =
        serde_json::from_str(r#"{"phase":"Lobby","gameData":{"gameId":0}}"#).unwrap();
    assert_eq!(flow.snapshot().game_id, None);
}

#[test]
fn draft_projects_only_completed_ally_picks_and_public_roles() {
    let draft: ChampSelect = serde_json::from_str(r#"{
        "localPlayerCellId":2,
        "myTeam":[
            {"cellId":0,"assignedPosition":"top","championId":86,"summonerId":122},
            {"cellId":1,"assignedPosition":"","puuid":"ally-identity"},
            {"cellId":2,"assignedPosition":"middle","championId":115,"riotId":"discard-me"},
            {"cellId":4,"assignedPosition":"support"}
        ],
        "theirTeam":[{"cellId":7,"assignedPosition":"mid","championId":134,"puuid":"hidden-opponent"}],
        "actions":[
            [{"actorCellId":0,"championId":86,"type":"pick","completed":false,"isAllyAction":true}],
            [{"actorCellId":1,"championId":254,"type":"pick","completed":true,"isAllyAction":true}],
            [{"actorCellId":2,"championId":103,"type":"pick","completed":true,"isAllyAction":true}],
            [{"actorCellId":4,"championId":412,"type":"pick","completed":true,"isAllyAction":false}],
            [{"actorCellId":0,"championId":555,"type":"ban","completed":true,"isAllyAction":true}],
            [{"actorCellId":7,"championId":134,"type":"pick","completed":true,"isAllyAction":false}]
        ]
    }"#).unwrap();
    let json = serde_json::to_value(allied_draft(draft)).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "picks":[null,null,"Ahri",null,null], "unassigned":["Vi"], "role":"Mid", "champion":"Ahri"
        })
    );
}
