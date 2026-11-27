//! Finding the League client and talking to it.
//!
//! Credentials come from the `LeagueClientUx.exe` command line
//! (`--app-port=NNNN --remoting-auth-token=XXXX`). If the command line can't be read
//! (e.g. the client runs elevated and we don't), we fall back to the `lockfile`:
//! `LeagueClient:<pid>:<port>:<password>:https`.
//!
//! The LCU serves HTTPS on 127.0.0.1 with a Riot-signed certificate that Windows does not trust,
//! hence `danger_accept_invalid_certs(true)`. That is acceptable only because we ONLY ever
//! connect to 127.0.0.1 (the base URL is built here, never from outside input).

use std::{ffi::OsStr, fmt, path::PathBuf, time::Duration};

use reqwest::Method;
use serde_json::Value;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

const CLIENT_EXE: &str = "LeagueClientUx.exe";

#[derive(Debug, Clone)]
pub struct LcuCredentials {
    pub port: u16,
    pub password: String,
    pub protocol: String,
}

/// Keeps one `System` alive so repeated scans reuse its allocations.
pub struct LcuDiscovery {
    sys: System,
}

impl LcuDiscovery {
    pub fn new() -> Self {
        Self { sys: System::new() }
    }

    /// Blocking (process scan + small file reads). Call from `spawn_blocking`.
    pub fn discover(&mut self) -> Option<LcuCredentials> {
        self.from_process().or_else(read_lockfile)
    }

    fn from_process(&mut self) -> Option<LcuCredentials> {
        self.sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::default().with_cmd(UpdateKind::OnlyIfNotSet),
        );

        for proc_ in self.sys.processes_by_exact_name(OsStr::new(CLIENT_EXE)) {
            let mut port: Option<u16> = None;
            let mut token: Option<String> = None;
            for arg in proc_.cmd() {
                let arg = arg.to_string_lossy();
                let arg = arg.trim_matches('"');
                if let Some(p) = arg.strip_prefix("--app-port=") {
                    port = p.trim_matches('"').parse().ok();
                } else if let Some(t) = arg.strip_prefix("--remoting-auth-token=") {
                    token = Some(t.trim_matches('"').to_string());
                }
            }
            if let (Some(port), Some(password)) = (port, token) {
                return Some(LcuCredentials {
                    port,
                    password,
                    protocol: "https".to_string(),
                });
            }
        }
        None
    }
}

fn lockfile_candidates() -> Vec<PathBuf> {
    let mut v = Vec::new();
    // Escape hatch for non-default installs: set LCU_LOCKFILE to the full lockfile path.
    if let Some(p) = std::env::var_os("LCU_LOCKFILE") {
        v.push(PathBuf::from(p));
    }
    for drive in ['C', 'D', 'E', 'F'] {
        v.push(PathBuf::from(format!(
            r"{drive}:\Riot Games\League of Legends\lockfile"
        )));
        v.push(PathBuf::from(format!(
            r"{drive}:\Program Files\Riot Games\League of Legends\lockfile"
        )));
        v.push(PathBuf::from(format!(
            r"{drive}:\Program Files (x86)\Riot Games\League of Legends\lockfile"
        )));
    }
    v
}

fn read_lockfile() -> Option<LcuCredentials> {
    lockfile_candidates().into_iter().find_map(|path| {
        let text = std::fs::read_to_string(path).ok()?;
        // name:pid:port:password:protocol
        let parts: Vec<&str> = text.trim().split(':').collect();
        if parts.len() < 5 {
            return None;
        }
        Some(LcuCredentials {
            port: parts[2].parse().ok()?,
            password: parts[3].to_string(),
            protocol: parts[4].to_string(),
        })
    })
}

#[derive(Debug)]
pub enum LcuError {
    Http(reqwest::Error),
    Status(u16),
    /// Write request refused by the client (status + the LCU's own error message).
    Rejected {
        status: u16,
        message: String,
    },
}

impl LcuError {
    /// Connection-level failure or rejected credentials: the client is gone or restarted
    /// (new port / password), so the caller should drop this client and re-discover.
    pub fn is_fatal(&self) -> bool {
        match self {
            LcuError::Http(e) => e.is_connect() || e.is_timeout() || e.is_request(),
            LcuError::Status(s) => *s == 401 || *s == 403,
            LcuError::Rejected { status, .. } => *status == 401 || *status == 403,
        }
    }
}

impl fmt::Display for LcuError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LcuError::Http(e) => write!(f, "http error: {e}"),
            LcuError::Status(s) => write!(f, "unexpected status {s}"),
            LcuError::Rejected { status, message } => {
                write!(f, "client rejected the request ({status}): {message}")
            }
        }
    }
}

impl From<reqwest::Error> for LcuError {
    fn from(e: reqwest::Error) -> Self {
        LcuError::Http(e)
    }
}

#[derive(Clone)]
pub struct LcuClient {
    http: reqwest::Client,
    base: String,
    password: String,
}

impl LcuClient {
    pub fn new(creds: &LcuCredentials) -> Result<Self, reqwest::Error> {
        let http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .no_proxy() // never route localhost traffic through a system proxy
            .timeout(Duration::from_millis(1500))
            .connect_timeout(Duration::from_millis(800))
            .pool_max_idle_per_host(1)
            .build()?;
        Ok(Self {
            http,
            base: format!("{}://127.0.0.1:{}", creds.protocol, creds.port),
            password: creds.password.clone(),
        })
    }

    /// 200 -> Some(json), 404 -> None (resource not available right now, e.g. no champ select),
    /// anything else -> Err.
    pub async fn get(&self, path: &str) -> Result<Option<Value>, LcuError> {
        let resp = self
            .http
            .get(format!("{}{}", self.base, path))
            .basic_auth("riot", Some(&self.password))
            .send()
            .await?;

        match resp.status().as_u16() {
            200 => Ok(Some(resp.json::<Value>().await?)),
            404 => Ok(None),
            other => Err(LcuError::Status(other)),
        }
    }

    /// Like `get`, with a longer budget for big payloads (match history, timelines).
    pub async fn get_slow(&self, path: &str) -> Result<Option<Value>, LcuError> {
        let resp = self
            .http
            .get(format!("{}{}", self.base, path))
            .basic_auth("riot", Some(&self.password))
            .timeout(Duration::from_secs(10))
            .send()
            .await?;

        match resp.status().as_u16() {
            200 => Ok(Some(resp.json::<Value>().await?)),
            404 => Ok(None),
            other => Err(LcuError::Status(other)),
        }
    }

    /// POST / PUT / PATCH / DELETE with an optional JSON body.
    /// Any 2xx -> Ok (Some(json) when the response has a body, None for 204 / empty).
    /// Anything else -> Err(Rejected) carrying the LCU's own `message` so the UI can show it.
    pub async fn send(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Option<Value>, LcuError> {
        let mut req = self
            .http
            .request(method, format!("{}{}", self.base, path))
            .basic_auth("riot", Some(&self.password))
            .timeout(Duration::from_secs(4)); // writes may be slower than the 1.5 s read budget
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().await?;
        let status = resp.status();
        let text = resp.text().await?;

        if status.is_success() {
            if text.trim().is_empty() {
                return Ok(None);
            }
            return Ok(serde_json::from_str(&text).ok());
        }

        let message = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("message").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_else(|| text.chars().take(200).collect());
        Err(LcuError::Rejected {
            status: status.as_u16(),
            message,
        })
    }
}
