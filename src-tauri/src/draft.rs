use crate::db::ChampionEntry;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const ROLES: [&str; 5] = ["Top", "Jungle", "Mid", "ADC", "Support"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    blue_picks: [Option<String>; 5],
    red_picks: [Option<String>; 5],
    blue_bans: [Option<String>; 5],
    red_bans: [Option<String>; 5],
    #[serde(default)]
    accept_mirrors: bool,
    side: Side,
    role: Role,
}

#[derive(Clone, Copy, Deserialize)]
enum Side {
    Blue,
    Red,
}

#[derive(Clone, Copy, Deserialize)]
enum Role {
    Top,
    Jungle,
    Mid,
    #[serde(rename = "ADC")]
    Adc,
    Support,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    blue: Composition,
    red: Composition,
    picks: Vec<Recommendation>,
    bans: Vec<Recommendation>,
    win_conditions: Vec<&'static str>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Composition {
    revealed: usize,
    profiled: usize,
    damage: Option<[u8; 3]>,
    cc: usize,
    engage: usize,
    peel: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Recommendation {
    id: i64,
    champion: String,
    role: String,
    tier: String,
    style: String,
    reason: String,
    matchup_notes: String,
}

struct Profile {
    name: &'static str,
    damage: [u8; 3],
    cc: usize,
    engage: usize,
    peel: usize,
}

const fn profile(
    name: &'static str,
    damage: [u8; 3],
    cc: usize,
    engage: usize,
    peel: usize,
) -> Profile {
    Profile {
        name,
        damage,
        cc,
        engage,
        peel,
    }
}

// Approximate champion archetypes for planning. These values are independent of items and patch statistics.
const CATALOG: &[Profile] = &[
    profile("Ahri", [8, 69, 23], 2, 1, 2),
    profile("Ashe", [93, 7, 0], 3, 3, 3),
    profile("Blitzcrank", [24, 76, 0], 3, 3, 1),
    profile("Caitlyn", [96, 4, 0], 1, 0, 1),
    profile("Darius", [66, 0, 34], 1, 1, 1),
    profile("Ezreal", [75, 25, 0], 0, 0, 0),
    profile("Garen", [79, 0, 21], 1, 0, 1),
    profile("Janna", [9, 91, 0], 3, 0, 3),
    profile("Jarvan IV", [85, 15, 0], 3, 3, 1),
    profile("Jinx", [96, 4, 0], 1, 0, 1),
    profile("Kai'Sa", [54, 46, 0], 0, 1, 0),
    profile("Karma", [7, 93, 0], 2, 0, 3),
    profile("Kha'Zix", [91, 9, 0], 1, 1, 1),
    profile("Lee Sin", [89, 11, 0], 2, 2, 2),
    profile("Leona", [17, 83, 0], 3, 3, 2),
    profile("Lulu", [12, 88, 0], 3, 0, 3),
    profile("Malphite", [18, 82, 0], 2, 3, 1),
    profile("Nautilus", [19, 81, 0], 3, 3, 2),
    profile("Orianna", [11, 89, 0], 2, 2, 2),
    profile("Ornn", [45, 55, 0], 3, 3, 2),
    profile("Rell", [13, 87, 0], 3, 3, 2),
    profile("Renekton", [89, 11, 0], 2, 2, 0),
    profile("Sejuani", [23, 77, 0], 3, 3, 2),
    profile("Syndra", [6, 84, 10], 2, 1, 2),
    profile("Thresh", [29, 71, 0], 3, 2, 3),
    profile("Twisted Fate", [21, 79, 0], 2, 2, 1),
    profile("Vi", [91, 9, 0], 2, 3, 1),
    profile("Viktor", [6, 94, 0], 2, 0, 2),
    profile("Xayah", [94, 6, 0], 2, 0, 2),
    profile("Zed", [92, 8, 0], 0, 1, 0),
];

fn key(name: &str) -> String {
    name.chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn find_profile(name: &str) -> Option<&'static Profile> {
    let name = key(name);
    CATALOG.iter().find(|profile| key(profile.name) == name)
}

fn composition(picks: &[Option<String>; 5]) -> Composition {
    let known: Vec<_> = picks
        .iter()
        .flatten()
        .filter_map(|pick| find_profile(pick))
        .collect();
    let profiled = known.len();
    let damage = if profiled > 0 {
        let totals = known.iter().fold([0; 3], |mut totals, profile| {
            for (total, contribution) in totals.iter_mut().zip(profile.damage) {
                *total += usize::from(contribution);
            }
            totals
        });
        let mut share = totals.map(|total| (total / profiled) as u8);
        let mut order = [0, 1, 2];
        order.sort_by_key(|&index| std::cmp::Reverse(totals[index] % profiled));
        let missing = 100 - share.iter().sum::<u8>();
        for &index in &order[..usize::from(missing)] {
            share[index] += 1;
        }
        Some(share)
    } else {
        None
    };

    Composition {
        revealed: picks.iter().flatten().count(),
        profiled,
        damage,
        cc: known.iter().map(|profile| profile.cc).sum(),
        engage: known.iter().map(|profile| profile.engage).sum(),
        peel: known.iter().map(|profile| profile.peel).sum(),
    }
}

pub fn review(board: Board, pool: &[ChampionEntry]) -> Result<Review, String> {
    let seen_picks: Vec<_> = board
        .blue_picks
        .iter()
        .chain(&board.red_picks)
        .flatten()
        .collect();
    let seen_bans: Vec<_> = board
        .blue_bans
        .iter()
        .chain(&board.red_bans)
        .flatten()
        .collect();
    if seen_picks
        .iter()
        .chain(&seen_bans)
        .any(|name| key(name).is_empty() || name.chars().count() > 48)
    {
        return Err("Enter revealed champion names of 1–48 characters.".into());
    }
    let taken: HashSet<_> = seen_picks.iter().map(|name| key(name)).collect();
    let banned: HashSet<_> = seen_bans.iter().map(|name| key(name)).collect();
    if (!board.accept_mirrors && taken.len() != seen_picks.len()) || !taken.is_disjoint(&banned) {
        return Err("A revealed pick cannot appear twice or also be banned.".into());
    }

    let blue = composition(&board.blue_picks);
    let red = composition(&board.red_picks);
    let (own_picks, opposing_picks, own, opposing) = match board.side {
        Side::Blue => (&board.blue_picks, &board.red_picks, &blue, &red),
        Side::Red => (&board.red_picks, &board.blue_picks, &red, &blue),
    };
    let role = board.role as usize;
    let opponent = opposing_picks[role].as_deref();
    let mut picks = Vec::new();
    let mut bans = Vec::new();
    for entry in pool {
        let champion = &entry.champion;
        let name = key(&champion.champion);
        if taken.contains(&name) || banned.contains(&name) {
            continue;
        }
        let priority = match champion.tier.as_str() {
            "S" => 60,
            "A" => 36,
            "B" => 14,
            _ => 0,
        };
        let profile = find_profile(&champion.champion);
        let mut score = priority;
        let reason = if champion.preference == "Ban" {
            let target_role = ROLES.iter().position(|&role| role == champion.role);
            if target_role.is_some_and(|index| opposing_picks[index].is_some()) {
                continue;
            }
            if profile.is_some_and(|profile| profile.engage >= 3) && own.engage > own.peel {
                score += 10;
                "Priority ban. Reduces opposing engage into a low-peel composition.".to_string()
            } else {
                format!("Saved priority ban for an open {} slot.", champion.role)
            }
        } else {
            if own_picks[role].is_some() || champion.role != ROLES[role] {
                continue;
            }
            let context = match (champion.style.as_str(), opponent) {
                ("Blind Pick", None) => {
                    score += 15;
                    "Saved blind pick for an unrevealed lane.".into()
                }
                ("Counter Pick", Some(name)) => {
                    score += 15;
                    format!("Saved counter-pick option to review against {name}.")
                }
                ("Comfort", _) => {
                    score += 7;
                    "Saved comfort pick.".into()
                }
                ("Counter Pick", None) => {
                    "Saved counter-pick option. Evaluate after the lane is revealed.".into()
                }
                _ => "Saved blind-pick option.".into(),
            };
            let addition = match (own.damage, profile) {
                (Some([ad, _, _]), Some(profile)) if ad >= 64 && profile.damage[1] >= 60 => {
                    Some("Adds magic damage to a physical-heavy lineup.")
                }
                (Some([_, ap, _]), Some(profile)) if ap >= 64 && profile.damage[0] >= 60 => {
                    Some("Adds physical damage to a magic-heavy lineup.")
                }
                (_, Some(profile))
                    if opposing.engage >= 5 && own.peel < own.engage && profile.peel >= 2 =>
                {
                    Some("Adds peel against revealed engage.")
                }
                (_, Some(profile))
                    if own.profiled >= 2 && own.engage <= 1 && profile.engage >= 2 =>
                {
                    Some("Adds a dependable engage option.")
                }
                _ => None,
            };
            if let Some(addition) = addition {
                score += 12;
                format!("{context} {addition}")
            } else {
                context
            }
        };
        let recommendation = Recommendation {
            id: entry.id,
            champion: champion.champion.clone(),
            role: champion.role.clone(),
            tier: champion.tier.clone(),
            style: champion.style.clone(),
            reason,
            matchup_notes: champion.matchup_notes.clone(),
        };
        let group = if champion.preference == "Ban" {
            &mut bans
        } else {
            &mut picks
        };
        group.push((score, recommendation));
    }

    let mut win_conditions = Vec::new();
    if let Some([ad, ap, _]) = own.damage {
        if ad >= 65 || ap >= 65 {
            win_conditions.push(
                "Diversify damage in the remaining picks or plan around a single damage profile.",
            );
        }
        if own.engage >= own.peel && own.engage >= 4 {
            win_conditions.push("Set up vision with teammates and coordinate one clear engage.");
        }
        if own.peel >= 4 && (own.peel >= own.engage || opposing.engage >= 5) {
            win_conditions
                .push("Protect your backline and keep peel available for the opposing engage.");
        }
        if win_conditions.is_empty() {
            win_conditions.push("Take fights with numbers advantage and use lane priority to set up the next objective.");
        }
    } else {
        win_conditions
            .push("Reveal champion picks to build a composition and identify a win condition.");
    }

    Ok(Review {
        blue,
        red,
        picks: rank(picks),
        bans: rank(bans),
        win_conditions,
    })
}

fn rank(mut candidates: Vec<(i32, Recommendation)>) -> Vec<Recommendation> {
    candidates.sort_by(|(left_score, left), (right_score, right)| {
        right_score
            .cmp(left_score)
            .then_with(|| left.champion.cmp(&right.champion))
    });
    let mut unique = HashSet::new();
    candidates
        .into_iter()
        .map(|(_, item)| item)
        .filter(|item| unique.insert(key(&item.champion)))
        .take(5)
        .collect()
}

#[cfg(test)]
mod tests;
