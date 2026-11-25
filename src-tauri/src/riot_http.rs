use reqwest::{redirect::Policy, Certificate, Client, RequestBuilder, StatusCode};
use serde::de::DeserializeOwned;
use std::{error::Error, io::ErrorKind, sync::OnceLock, time::Duration};

// The only callers use fixed HTTPS URLs on 127.0.0.1.
const RIOT_ROOT: &[u8] = include_bytes!("../certs/riotgames.pem");
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
static CLIENT: OnceLock<Result<Client, &'static str>> = OnceLock::new();

pub fn client() -> Result<&'static Client, &'static str> {
    CLIENT
        .get_or_init(|| {
            let certificate =
                Certificate::from_pem(RIOT_ROOT).map_err(|_| "Invalid Riot root certificate.")?;
            Client::builder()
                .tls_backend_native()
                .tls_certs_only([certificate])
                // The launcher uses a Riot-issued desktop certificate whose name can differ
                // from the fixed loopback IP. Chain verification stays pinned to Riot's CA.
                .tls_danger_accept_invalid_hostnames(true)
                .no_proxy()
                .redirect(Policy::none())
                .timeout(Duration::from_secs(2))
                .build()
                .map_err(|_| "Could not initialize Riot loopback TLS.")
        })
        .as_ref()
        .map_err(|error| *error)
}

pub async fn read<T: DeserializeOwned>(request: RequestBuilder) -> Result<Option<T>, &'static str> {
    let mut response = match request.send().await {
        Ok(response) if response.status() == StatusCode::OK => response,
        Ok(response)
            if matches!(
                response.status(),
                StatusCode::NOT_FOUND | StatusCode::SERVICE_UNAVAILABLE
            ) =>
        {
            return Ok(None)
        }
        Ok(_) => return Err("The local Riot endpoint returned an unexpected status."),
        Err(error) if error.is_connect() && connection_refused(&error) => return Ok(None),
        Err(_) => return Err("The local Riot endpoint could not be read."),
    };
    let mut data = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "The local Riot response was interrupted.")?
    {
        if data.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("The local Riot response exceeded the size limit.");
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data)
        .map(Some)
        .map_err(|_| "Unexpected local Riot response format.")
}

fn connection_refused(error: &reqwest::Error) -> bool {
    let mut cause: Option<&dyn Error> = Some(error);
    while let Some(error) = cause {
        if error
            .downcast_ref::<std::io::Error>()
            .is_some_and(|error| error.kind() == ErrorKind::ConnectionRefused)
        {
            return true;
        }
        cause = error.source();
    }
    false
}
