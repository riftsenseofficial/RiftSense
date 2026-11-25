use super::*;
use serde_json::json;

#[test]
fn maps_official_runes_abilities_and_summoners_rift_items() {
    let icon = json!({"full":"AhriQ.png"});
    let spell = json!({"image":icon,"name":"Orb of Deception"});
    let champions = serde_json::from_value(json!({"version":"16.23.1","data":{"Ahri":{
        "id":"Ahri","name":"Ahri","image":{"full":"Ahri.png"},"tags":["Mage"],"spells":[spell]
    }}}))
    .unwrap();
    let item = |map: bool| json!({"name":"Doran's Ring","image":{"full":"1056.png"},"maps":{"11":map},"gold":{"purchasable":true}});
    let items = serde_json::from_value(
        json!({"version":"16.23.1","data":{"1056":item(true),"9999":item(false)}}),
    )
    .unwrap();
    let spells = serde_json::from_value(json!({"version":"16.23.1","data":{"SummonerFlash":{
        "id":"SummonerFlash","name":"Flash","image":{"full":"SummonerFlash.png"},"modes":["CLASSIC"]
    }}}))
    .unwrap();
    let trees = (0..5)
        .map(|index| RawTree {
            id: index,
            name: "Tree".into(),
            icon: "perk-images/tree.png".into(),
            slots: (0..4)
                .map(|id| RawRow {
                    runes: vec![RawRune {
                        id,
                        name: "Rune".into(),
                        icon: "perk-images/rune.png".into(),
                    }],
                })
                .collect(),
        })
        .collect();
    let data = normalize("16.23.1".into(), champions, items, spells, trees).unwrap();
    assert_eq!(data.champions[0].abilities[0].image, "spell/AhriQ.png");
    assert_eq!(data.champions[0].tags, ["Mage"]);
    assert!(data.items.contains_key("1056") && !data.items.contains_key("9999"));
    assert_eq!(
        data.spells["SummonerFlash"].image,
        "spell/SummonerFlash.png"
    );
    assert_eq!(data.trees[0].rows.len(), 4);
}
#[test]
fn validates_cdn_paths_and_keeps_offline_catalog_and_assets() {
    let catalog = Catalog::bundled();
    assert!(catalog.usable());
    assert!(catalog.images().contains("splash/Ahri_0.jpg"));
    assert!(catalog.images().contains("spell/AhriQ.png"));
    assert_eq!(
        image_url("16.23.1", "splash/Ahri_0.jpg").unwrap(),
        format!("{CDN}/cdn/img/champion/splash/Ahri_0.jpg")
    );
    assert!(image_url("16.23.1", "item/../../other.png").is_none());
    assert!(image_url("16.23.1", "item/1056.png?anything").is_none());
    assert!(image_url("bogus", "champion/Ahri.png").is_none());
    assert!(verify_image("item/1056.png", b"<html>").is_none());
    let state = DataDragon::new(PathBuf::from("no-data-dragon-test-cache"));
    assert_eq!(state.cached().source, "bundled");
}

#[test]
fn cached_patch_is_read_offline_and_corrupt_cache_uses_bundle() {
    let suffix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let directory =
        std::env::temp_dir().join(format!("riftsense-dragon-{}-{suffix}", std::process::id()));
    let state = DataDragon::new(directory.clone());
    let mut previous = Catalog::bundled().clone();
    previous.patch = "16.22.1".into();
    let path = directory.join("catalog.json");
    atomic_store(&path, &serde_json::to_vec(&previous).unwrap()).unwrap();
    let cached = state.cached();
    assert_eq!(cached.source, "cached");
    assert_eq!(cached.catalog.patch, "16.22.1");
    atomic_store(&path, b"{truncated").unwrap();
    let fallback = state.cached();
    assert_eq!(fallback.source, "bundled");
    assert_eq!(fallback.catalog.patch, Catalog::bundled().patch);
    fs::remove_dir_all(directory).unwrap();
}
