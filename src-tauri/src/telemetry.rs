use serde::Serialize;
use std::{sync::Mutex, time::Instant};
use sysinfo::{System, MINIMUM_CPU_UPDATE_INTERVAL};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySnapshot {
    cpu_percent: Option<f32>,
    memory_used_bytes: u64,
    memory_total_bytes: u64,
}

pub struct TelemetryState(pub Mutex<Monitor>);

pub struct Monitor {
    system: System,
    cpu_sampled_at: Option<Instant>,
    cpu_percent: Option<f32>,
}

impl Monitor {
    pub fn new() -> Self {
        Self {
            system: System::new(),
            cpu_sampled_at: None,
            cpu_percent: None,
        }
    }

    pub fn sample(&mut self) -> TelemetrySnapshot {
        match self.cpu_sampled_at {
            None => {
                self.system.refresh_cpu_usage();
                self.cpu_sampled_at = Some(Instant::now());
            }
            Some(previous) if previous.elapsed() >= MINIMUM_CPU_UPDATE_INTERVAL => {
                self.system.refresh_cpu_usage();
                self.cpu_sampled_at = Some(Instant::now());
                self.cpu_percent = Some(self.system.global_cpu_usage().clamp(0.0, 100.0));
            }
            Some(_) => {}
        }
        self.system.refresh_memory();
        TelemetrySnapshot {
            cpu_percent: self.cpu_percent,
            memory_used_bytes: self.system.used_memory(),
            memory_total_bytes: self.system.total_memory(),
        }
    }
}
