//! Live memory figure for the "Zero-Lag • XX MB RAM" badge.
//!
//! What is measured: our process PLUS every descendant (the WebView2 `msedgewebview2.exe` tree).
//!
//! Windows: the number is the **private working set**, the same quantity Task Manager shows in
//! its "Memory (private working set)" column. A plain working-set sum (what `sysinfo::memory()`
//! returns) counts the shared pages of system DLLs (ntdll, kernel32, the Edge runtime, ...) once
//! for EVERY process, so a WebView2 tree of 6-8 processes looks 40-80 MB heavier than it is.
//! We walk each process' working-set page list with `K32QueryWorkingSet` and count only pages
//! that are not flagged shareable. No extra crate is needed: the three kernel32 functions used
//! are declared by hand below.
//!
//! Other platforms (dev on macOS / Linux): falls back to the sysinfo working-set sum.
//!
//! The result is cached for 5 s so several callers never multiply the cost, and the whole thing
//! (process list refresh + page walk) stays in the low tens of milliseconds.

use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    time::{Duration, Instant},
};

use sysinfo::{get_current_pid, Pid, ProcessesToUpdate, System};

const CACHE_TTL: Duration = Duration::from_secs(5);

struct Cache {
    at: Instant,
    mb: f64,
}

pub struct MemoryMonitor {
    sys: Mutex<System>,
    cache: Mutex<Option<Cache>>,
}

impl MemoryMonitor {
    pub fn new() -> Self {
        Self {
            sys: Mutex::new(System::new()),
            cache: Mutex::new(None),
        }
    }
}

// ------------------------------------------------------------------ Windows: private working set

#[cfg(windows)]
mod win {
    use std::ffi::c_void;

    type Handle = *mut c_void;

    const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
    const PROCESS_VM_READ: u32 = 0x0010;
    const ERROR_BAD_LENGTH: i32 = 24;

    /// One entry of `PSAPI_WORKING_SET_INFORMATION::WorkingSetInfo` is a pointer-sized bitfield:
    /// bits 0-4 Protection, bits 5-7 ShareCount, bit 8 Shared, bits 9-11 reserved, rest = page.
    const SHARED_BIT: usize = 1 << 8;
    const PAGE_SIZE: u64 = 4096;
    const MAX_ENTRIES: usize = 32 * 1024 * 1024; // 128 GiB of address space: sanity cap

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(desired_access: u32, inherit_handle: i32, process_id: u32) -> Handle;
        fn CloseHandle(handle: Handle) -> i32;
        /// Exported by kernel32 since Windows 7 (forwarder of psapi!QueryWorkingSet).
        fn K32QueryWorkingSet(process: Handle, info: *mut c_void, cb: u32) -> i32;
    }

    struct OwnedHandle(Handle);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            // SAFETY: the handle came from a successful OpenProcess and is closed exactly once.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    /// Private (non-shareable) working-set bytes of one process, or `None` when the process can't
    /// be opened (exited, or protected) or the page list can't be read.
    pub fn private_bytes(pid: u32) -> Option<u64> {
        // SAFETY: plain FFI call; a null return means failure and is handled.
        let raw = unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid) };
        if raw.is_null() {
            return None;
        }
        let handle = OwnedHandle(raw);

        // Buffer layout = PSAPI_WORKING_SET_INFORMATION: [NumberOfEntries, entry0, entry1, ...],
        // every slot one `usize`. Start with room for 64k pages (a 256 MB working set; the
        // buffer itself is 512 KiB) and grow when Windows reports ERROR_BAD_LENGTH.
        let mut slots: usize = 1 + 64 * 1024;
        for _ in 0..4 {
            let mut buf: Vec<usize> = vec![0; slots];
            let cb = (buf.len() * std::mem::size_of::<usize>()).min(u32::MAX as usize) as u32;
            // SAFETY: `buf` is valid for `cb` bytes and properly aligned for usize.
            let ok = unsafe { K32QueryWorkingSet(handle.0, buf.as_mut_ptr().cast(), cb) };
            if ok != 0 {
                let n = buf[0].min(buf.len() - 1);
                let private = buf[1..=n].iter().filter(|e| **e & SHARED_BIT == 0).count() as u64;
                return Some(private * PAGE_SIZE);
            }
            if std::io::Error::last_os_error().raw_os_error() != Some(ERROR_BAD_LENGTH) {
                return None;
            }
            // On ERROR_BAD_LENGTH the first slot holds the needed entry count. Add headroom,
            // because the working set can grow between the two calls.
            let needed = buf[0];
            if needed == 0 || needed > MAX_ENTRIES {
                return None;
            }
            slots = needed + needed / 4 + 1024;
        }
        None
    }
}

/// Bytes for one process: private working set on Windows, working set elsewhere.
fn process_bytes(sys: &System, pid: Pid) -> u64 {
    #[cfg(windows)]
    {
        // Deliberately NO fallback to sysinfo's working set when the page walk fails: that number
        // contains the shared DLL pages we are trying to exclude. A process we can't open is
        // skipped instead (it only ever under-counts by that one process).
        let _ = sys;
        win::private_bytes(pid.as_u32()).unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        sys.process(pid).map(|p| p.memory()).unwrap_or(0)
    }
}

fn measure(sys: &mut System, root: Pid) -> f64 {
    // Memory only: no cmdline / cwd / exe lookups, so the refresh stays cheap.
    sys.refresh_processes(ProcessesToUpdate::All, true);

    let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
    for (pid, proc_) in sys.processes() {
        if let Some(parent) = proc_.parent() {
            children.entry(parent).or_default().push(*pid);
        }
    }

    let mut seen: HashSet<Pid> = HashSet::new();
    let mut stack = vec![root];
    let mut bytes: u64 = 0;
    while let Some(pid) = stack.pop() {
        if !seen.insert(pid) {
            continue;
        }
        bytes += process_bytes(sys, pid);
        if let Some(kids) = children.get(&pid) {
            stack.extend(kids.iter().copied());
        }
    }

    let mb = bytes as f64 / 1_048_576.0;
    (mb * 10.0).round() / 10.0
}

/// App memory in MB (rounded to 0.1): private working set of this app and its WebView2 tree.
#[tauri::command]
pub async fn get_app_memory_mb(state: tauri::State<'_, MemoryMonitor>) -> Result<f64, String> {
    {
        let cache = state
            .cache
            .lock()
            .map_err(|_| "memory cache poisoned".to_string())?;
        if let Some(c) = cache.as_ref() {
            if c.at.elapsed() < CACHE_TTL {
                return Ok(c.mb);
            }
        }
    }

    let root = get_current_pid().map_err(|e| e.to_string())?;
    let mb = {
        let mut sys = state
            .sys
            .lock()
            .map_err(|_| "memory monitor poisoned".to_string())?;
        measure(&mut sys, root)
    };

    if let Ok(mut cache) = state.cache.lock() {
        *cache = Some(Cache {
            at: Instant::now(),
            mb,
        });
    }
    Ok(mb)
}
