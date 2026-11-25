use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Client, Response};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, Instant},
};
use tauri::{async_runtime, State};

const CDN: &str = "https://ddragon.leagueoflegends.com";
const BUNDLED: &str = include_str!("../../src/assets/ddragon-catalog.json");
const MAX_JSON: usize = 5 * 1024 * 1024;
const MAX_IMAGE: usize = 768 * 1024;
const REFRESH_INTERVAL: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Deserialize, Serialize)]
pub struct Icon {
    name: String,
    image: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Champion {
    id: String,
    name: String,
    portrait: String,
    tags: Vec<String>,
    abilities: Vec<Icon>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Rune {
    id: u32,
    name: String,
    image: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Tree {
    id: u32,
    name: String,
    image: String,
    rows: Vec<Vec<Rune>>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Catalog {
    patch: String,
    champions: Vec<Champion>,
    items: BTreeMap<String, Icon>,
    spells: BTreeMap<String, Icon>,
    trees: Vec<Tree>,
    shards: BTreeMap<String, Icon>,
}

#[derive(Clone, Serialize)]
pub struct CatalogStatus {
    catalog: Catalog,
    source: &'static str,
}

impl Catalog {
    fn bundled() -> &'static Self {
        static CATALOG: OnceLock<Catalog> = OnceLock::new();
        CATALOG.get_or_init(|| {
            serde_json::from_str(BUNDLED).expect("valid bundled Data Dragon catalog")
        })
    }

    fn usable(&self) -> bool {
        valid_patch(&self.patch)
            && !self.champions.is_empty()
            && !self.items.is_empty()
            && !self.spells.is_empty()
            && self.trees.len() == 5
            && self
                .trees
                .iter()
                .all(|tree| tree.rows.len() == 4 && tree.rows.iter().all(|row| !row.is_empty()))
    }

    fn images(&self) -> HashSet<String> {
        let champions = self.champions.iter().flat_map(|champion| {
            [
                champion.portrait.clone(),
                format!("splash/{}_0.jpg", champion.id),
            ]
            .into_iter()
            .chain(
                champion
                    .abilities
                    .iter()
                    .map(|ability| ability.image.clone()),
            )
        });
        let runes = self.trees.iter().flat_map(|tree| {
            std::iter::once(tree.image.clone())
                .chain(tree.rows.iter().flatten().map(|rune| rune.image.clone()))
        });
        champions
            .chain(runes)
            .chain(
                self.items
                    .values()
                    .chain(self.spells.values())
                    .chain(self.shards.values())
                    .map(|icon| icon.image.clone()),
            )
            .collect()
    }
}

#[derive(Deserialize)]
struct Envelope<T> {
    #[serde(default)]
    version: String,
    data: BTreeMap<String, T>,
}

#[derive(Deserialize)]
struct FileName {
    full: String,
}

#[derive(Deserialize)]
struct RawChampion {
    id: String,
    name: String,
    image: FileName,
    tags: Vec<String>,
    spells: Vec<RawIcon>,
}

#[derive(Deserialize)]
struct RawIcon {
    name: String,
    image: FileName,
}

#[derive(Deserialize)]
struct RawItem {
    #[serde(flatten)]
    icon: RawIcon,
    maps: BTreeMap<String, bool>,
    gold: ItemGold,
}

#[derive(Deserialize)]
struct ItemGold {
    purchasable: bool,
}

#[derive(Deserialize)]
struct RawSpell {
    id: String,
    modes: Vec<String>,
    #[serde(flatten)]
    icon: RawIcon,
}

#[derive(Deserialize)]
struct RawTree {
    id: u32,
    name: String,
    icon: String,
    slots: Vec<RawRow>,
}

#[derive(Deserialize)]
struct RawRow {
    runes: Vec<RawRune>,
}
#[derive(Deserialize)]
struct RawRune {
    id: u32,
    name: String,
    icon: String,
}

impl RawIcon {
    fn into_icon(self, directory: &str) -> Icon {
        Icon {
            name: self.name,
            image: format!("{directory}/{}", self.image.full),
        }
    }
}

fn normalize(
    patch: String,
    source: Envelope<RawChampion>,
    items: Envelope<RawItem>,
    spells: Envelope<RawSpell>,
    trees: Vec<RawTree>,
) -> Option<Catalog> {
    if source.version != patch || items.version != patch || spells.version != patch {
        return None;
    }
    let mut champions: Vec<_> = source
        .data
        .into_values()
        .map(|champion| Champion {
            id: champion.id,
            name: champion.name,
            portrait: format!("champion/{}", champion.image.full),
            tags: champion.tags,
            abilities: champion
                .spells
                .into_iter()
                .map(|spell| spell.into_icon("spell"))
                .collect(),
        })
        .collect();
    champions.sort_by_cached_key(|champion| champion.name.to_lowercase());
    let items = items
        .data
        .into_iter()
        .filter(|(_, item)| item.maps.get("11") == Some(&true) && item.gold.purchasable)
        .map(|(id, item)| (id, item.icon.into_icon("item")))
        .collect();
    let spells = spells
        .data
        .into_values()
        .filter(|spell| spell.modes.iter().any(|mode| mode == "CLASSIC"))
        .map(|spell| (spell.id, spell.icon.into_icon("spell")))
        .collect();
    let trees = trees
        .into_iter()
        .map(|tree| Tree {
            id: tree.id,
            name: tree.name,
            image: tree.icon,
            rows: tree
                .slots
                .into_iter()
                .map(|row| {
                    row.runes
                        .into_iter()
                        .map(|rune| Rune {
                            id: rune.id,
                            name: rune.name,
                            image: rune.icon,
                        })
                        .collect()
                })
                .collect(),
        })
        .collect();
    let catalog = Catalog {
        patch,
        champions,
        items,
        spells,
        trees,
        shards: Catalog::bundled().shards.clone(),
    };
    catalog.usable().then_some(catalog)
}

fn valid_patch(patch: &str) -> bool {
    patch.split('.').count() == 3
        && patch.split('.').all(|part| {
            !part.is_empty() && part.len() <= 4 && part.bytes().all(|byte| byte.is_ascii_digit())
        })
}

fn image_url(patch: &str, image: &str) -> Option<String> {
    if !valid_patch(patch)
        || !image.split('/').all(|part| {
            !part.is_empty()
                && !part.contains("..")
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
        })
    {
        return None;
    }
    match image.split('/').next()? {
        "champion" | "spell" | "item" if image.ends_with(".png") => {
            Some(format!("{CDN}/cdn/{patch}/img/{image}"))
        }
        "perk-images" if image.ends_with(".png") => Some(format!("{CDN}/cdn/img/{image}")),
        "splash" if image.ends_with(".jpg") => Some(format!("{CDN}/cdn/img/champion/{image}")),
        _ => None,
    }
}

fn verify_image(image: &str, bytes: &[u8]) -> Option<&'static str> {
    if image.ends_with(".png") && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if image.ends_with(".jpg") && bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else {
        None
    }
}

async fn read_bytes(mut response: Response, limit: usize) -> Option<Vec<u8>> {
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|length| length > limit as u64)
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > limit {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

async fn json<T: serde::de::DeserializeOwned>(http: &Client, url: &str) -> Option<T> {
    let bytes = read_bytes(http.get(url).send().await.ok()?, MAX_JSON).await?;
    serde_json::from_slice(&bytes).ok()
}

fn atomic_store(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension(format!(
        "{}.{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    let result = fs::write(&temp, bytes).and_then(|_| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

pub struct DataDragon {
    directory: PathBuf,
    http: Option<Client>,
    last: async_runtime::Mutex<Option<(Instant, CatalogStatus)>>,
}

impl DataDragon {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            http: Client::builder()
                .tls_backend_native()
                .redirect(Policy::none())
                .connect_timeout(Duration::from_secs(3))
                .timeout(Duration::from_secs(8))
                .build()
                .ok(),
            last: async_runtime::Mutex::new(None),
        }
    }

    fn cached(&self) -> CatalogStatus {
        let file = self.directory.join("catalog.json");
        let catalog = fs::metadata(&file)
            .ok()
            .filter(|metadata| metadata.len() <= MAX_JSON as u64)
            .and_then(|_| fs::read(file).ok())
            .and_then(|bytes| serde_json::from_slice::<Catalog>(&bytes).ok())
            .filter(Catalog::usable);
        match catalog {
            Some(catalog) => CatalogStatus {
                catalog,
                source: "cached",
            },
            None => CatalogStatus {
                catalog: Catalog::bundled().clone(),
                source: "bundled",
            },
        }
    }

    async fn refresh(&self, current: CatalogStatus) -> Option<CatalogStatus> {
        let http = self.http.as_ref()?;
        let versions: Vec<String> = json(http, &format!("{CDN}/api/versions.json")).await?;
        let patch = versions.into_iter().find(|patch| valid_patch(patch))?;
        if patch == current.catalog.patch {
            return Some(CatalogStatus {
                catalog: current.catalog,
                source: "online",
            });
        }
        let endpoint = format!("{CDN}/cdn/{patch}/data/en_US");
        let urls = ["championFull", "item", "summoner", "runesReforged"]
            .map(|name| format!("{endpoint}/{name}.json"));
        let jobs = urls.map(|url| {
            let http = http.clone();
            async_runtime::spawn(async move { json::<serde_json::Value>(&http, &url).await })
        });
        let [champions, items, spells, trees] = jobs;
        let catalog = normalize(
            patch,
            serde_json::from_value(champions.await.ok()??).ok()?,
            serde_json::from_value(items.await.ok()??).ok()?,
            serde_json::from_value(spells.await.ok()??).ok()?,
            serde_json::from_value(trees.await.ok()??).ok()?,
        )?;
        if let Ok(bytes) = serde_json::to_vec(&catalog) {
            if atomic_store(&self.directory.join("catalog.json"), &bytes).is_ok() {
                if let Ok(patches) = fs::read_dir(self.directory.join("images")) {
                    for entry in patches.flatten() {
                        if entry
                            .file_name()
                            .to_str()
                            .is_some_and(|name| valid_patch(name) && name != catalog.patch)
                        {
                            let _ = fs::remove_dir_all(entry.path());
                        }
                    }
                }
            }
        }
        Some(CatalogStatus {
            catalog,
            source: "online",
        })
    }
}

#[tauri::command]
pub async fn dragon_catalog(
    state: State<'_, DataDragon>,
    refresh: bool,
) -> Result<CatalogStatus, String> {
    // Images and initial bundle reads stay available during a network refresh.
    if !refresh {
        return Ok(state.cached());
    }
    let mut last = state.last.lock().await;
    if let Some((checked, result)) = last.as_ref() {
        if checked.elapsed() < REFRESH_INTERVAL {
            return Ok(result.clone());
        }
    }
    let current = state.cached();
    let result = state.refresh(current.clone()).await.unwrap_or(current);
    *last = Some((Instant::now(), result.clone()));
    Ok(result)
}

#[tauri::command]
pub async fn dragon_images(
    state: State<'_, DataDragon>,
    patch: String,
    keys: Vec<String>,
) -> Result<BTreeMap<String, String>, String> {
    let current = state.cached();
    let catalog = if patch == current.catalog.patch {
        &current.catalog
    } else {
        Catalog::bundled()
    };
    if patch != catalog.patch {
        return Ok(BTreeMap::new());
    }
    let allowed = catalog.images();
    let mut jobs = Vec::new();
    for key in keys
        .into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .take(32)
    {
        if !allowed.contains(&key) {
            continue;
        }
        let Some(url) = image_url(&patch, &key) else {
            continue;
        };
        let path = state.directory.join("images").join(&patch).join(&key);
        let http = state.http.clone();
        jobs.push(async_runtime::spawn(async move {
            let cached = fs::metadata(&path)
                .ok()
                .filter(|metadata| metadata.len() <= MAX_IMAGE as u64)
                .and_then(|_| fs::read(&path).ok())
                .filter(|bytes| verify_image(&key, bytes).is_some());
            let bytes = match cached {
                Some(bytes) => bytes,
                None => {
                    let bytes = read_bytes(http?.get(url).send().await.ok()?, MAX_IMAGE).await?;
                    verify_image(&key, &bytes)?;
                    let _ = atomic_store(&path, &bytes);
                    bytes
                }
            };
            let mime = verify_image(&key, &bytes)?;
            Some((
                key,
                format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
            ))
        }));
    }
    let mut images = BTreeMap::new();
    for job in jobs {
        if let Ok(Some((key, value))) = job.await {
            images.insert(key, value);
        }
    }
    Ok(images)
}

#[cfg(test)]
mod tests;
