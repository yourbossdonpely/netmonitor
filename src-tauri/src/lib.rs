// NetMonitor by Don PELY
// Transparent, floating, always-on-top network traffic monitor.
// Rust side: reads OS network counters (sysinfo), maintains per-day totals
// persisted to disk so restarts neither lose nor double-count usage.

use chrono::{Datelike, Duration, Local, NaiveDate, Timelike};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Instant;
use sysinfo::Networks;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItemBuilder, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

static QUIT_REQUESTED: AtomicBool = AtomicBool::new(false);
static CLICK_THROUGH: AtomicBool = AtomicBool::new(false);
/// Handle to the tray "Click-through lock" check item, kept in sync from
/// every toggle path (widget button, tray menu, Ctrl+Alt+M).
static CLICK_ITEM: Mutex<Option<CheckMenuItem<tauri::Wry>>> = Mutex::new(None);

fn apply_click_through(app: &AppHandle, enabled: bool) {
    CLICK_THROUGH.store(enabled, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_ignore_cursor_events(enabled);
        let _ = win.emit("netmonitor:click-through", enabled);
    }
    if let Ok(guard) = CLICK_ITEM.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_checked(enabled);
        }
    }
}

fn toggle_click_through(app: &AppHandle) -> bool {
    let v = !CLICK_THROUGH.load(Ordering::SeqCst);
    apply_click_through(app, v);
    v
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct DayStat {
    /// Bytes received today (download).
    rx: u64,
    /// Bytes transmitted today (upload).
    tx: u64,
    /// Peak rates in bytes/sec today.
    peak_rx: u64,
    peak_tx: u64,
}

#[derive(Serialize, Deserialize, Default)]
struct Persisted {
    /// Last cumulative counters per interface: name -> [rx, tx].
    last: HashMap<String, [u64; 2]>,
    /// Daily totals keyed by local date "YYYY-MM-DD".
    days: BTreeMap<String, DayStat>,
    /// Internet quota in GiB (0 = off), set from Settings.
    #[serde(default)]
    quota_gb: f64,
    /// Billing-cycle start day of month (1..28; 0 in old files means 1).
    #[serde(default)]
    quota_cycle_day: u32,
    /// Local date (YYYY-MM-DD) of the last accrual poll — lets startup
    /// seeding tell same-day reopens apart from cross-day gaps.
    #[serde(default)]
    last_poll_date: String,
}

struct Inner {
    persisted: Persisted,
    path: PathBuf,
    last_save: Instant,
    /// Previous poll snapshot per filter key: key -> (instant, rx_total, tx_total).
    prev: HashMap<String, (Instant, u64, u64)>,
    /// Startup retroactive seeding completed (Windows per-day usage or fallback).
    seeded: bool,
    /// Set when a seed increased today's totals; consumed by the next poll.
    seed_applied_pending: bool,
}

struct AppState(Mutex<Inner>);

/// Lock the shared state, recovering from poisoning: a panicked thread must
/// never wedge every later poll behind a poisoned mutex.
fn lock_state(state: &AppState) -> std::sync::MutexGuard<'_, Inner> {
    state.0.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize)]
struct DayEntry {
    date: String,
    rx: u64,
    tx: u64,
    peak_rx: u64,
    peak_tx: u64,
    is_today: bool,
}

#[derive(Serialize)]
struct IfaceStat {
    name: String,
    rx: u64,
    tx: u64,
}

#[derive(Serialize)]
struct PollResult {
    /// Instantaneous rates in bytes/sec (frontend converts to KB/bits etc).
    down_bps: f64,
    up_bps: f64,
    today_rx: u64,
    today_tx: u64,
    today_peak_rx: u64,
    today_peak_tx: u64,
    month_rx: u64,
    month_tx: u64,
    year_rx: u64,
    year_tx: u64,
    all_rx: u64,
    all_tx: u64,
    quota_used_rx: u64,
    quota_used_tx: u64,
    quota_total_bytes: u64,
    quota_pct: Option<f64>,
    windows_seed_applied: bool,
    cumulative_rx: u64,
    cumulative_tx: u64,
    interfaces: Vec<String>,
    interface_stats: Vec<IfaceStat>,
    history: Vec<DayEntry>,
    today: String,
}

fn today_key() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// Driver-stack clone tags: filter layers (Npcap/WFP/QoS/…) whose IF rows
/// mirror a physical adapter's counters. Counting them would double-count.
const CLONE_TAGS: [&str; 9] = [
    "npcap",
    "-wfp",
    "lightweight filter",
    "qos packet scheduler",
    "native wifi filter",
    "virtual filtering platform",
    "vmswitch extension",
    "switch extension filter",
    "packet driver",
];

fn is_clone_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    CLONE_TAGS.iter().any(|t| lower.contains(t))
}

/// True for numbered bindings ("Adapter #2") when the plain adapter exists.
fn is_numbered_clone(
    name: &str,
    all_names: &std::collections::HashSet<String>,
) -> bool {
    if let Some(hash) = name.rfind(" #") {
        let (prefix, suffix) = name.split_at(hash);
        let digits = &suffix[2..];
        return !digits.is_empty()
            && digits.chars().all(|c| c.is_ascii_digit())
            && all_names.contains(prefix);
    }
    false
}

/// Start date of the current quota billing cycle (cycle_day clamped 1..28;
/// 0 in old state files means 1).
fn quota_cycle_start(today: NaiveDate, cycle_day: u32) -> NaiveDate {
    let cd = match cycle_day {
        0 => 1,
        d => d.min(28),
    };
    if today.day() >= cd {
        NaiveDate::from_ymd_opt(today.year(), today.month(), cd).unwrap_or(today)
    } else {
        let (py, pm) = if today.month() == 1 {
            (today.year() - 1, 12)
        } else {
            (today.year(), today.month() - 1)
        };
        NaiveDate::from_ymd_opt(py, pm, cd).unwrap_or(today)
    }
}

/// Merge a retroactive seed (Windows' own logged usage for today) into the
/// stored today totals: per-direction max, so seeding never lowers a total
/// the app already accrued itself.
fn apply_seed(rx: u64, tx: u64, seed: Option<(u64, u64)>) -> (u64, u64) {
    match seed {
        Some((srx, stx)) => (rx.max(srx), tx.max(stx)),
        None => (rx, tx),
    }
}

/// True when the machine booted today (uptime shorter than time since
/// midnight): then since-boot cumulative counters all belong to today.
fn booted_today(secs_since_midnight: u64, uptime_secs: u64) -> bool {
    uptime_secs <= secs_since_midnight
}

fn is_loopback(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    if n.contains("loopback") {
        return true;
    }
    // Linux "lo", macOS "lo0", BSD "lo1"...
    if let Some(rest) = n.strip_prefix("lo") {
        return rest.is_empty() || rest.chars().all(|c| c.is_ascii_digit());
    }
    // Windows default loopback adapter name.
    n.contains("loopback pseudo-interface")
}

fn save(inner: &Inner) {
    if let Ok(json) = serde_json::to_string_pretty(&inner.persisted) {
        let tmp = inner.path.with_extension("json.tmp");
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, &inner.path);
        }
    }
}

fn load(path: &PathBuf) -> Persisted {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(_) => Persisted::default(),
    }
}

fn read_counters_sysinfo() -> (HashMap<String, [u64; 2]>, std::collections::HashSet<String>) {
    let networks = Networks::new_with_refreshed_list();
    let mut map = HashMap::new();
    for (name, data) in networks.iter() {
        if is_loopback(name) {
            continue;
        }
        map.insert(name.clone(), [data.received(), data.transmitted()]);
    }
    let keys: std::collections::HashSet<String> = map.keys().cloned().collect();
    (map, keys)
}

/// Windows: native IP Helper API.
/// `GetIfTable2` enumerates interfaces; each row is then refreshed with
/// `GetIfEntry2` so InOctets/OutOctets are the freshest OS counters.
/// Loopback adapters (IF_TYPE_LOOPBACK = 24) are excluded.
///
/// The raw table also contains driver-stack clone rows (Npcap / WFP / QoS
/// filter layers and numbered bindings) that mirror a physical adapter's
/// counters — counting them would double-count traffic. Those are filtered
/// out. Returns (selectable interfaces, physical Ethernet/Wi-Fi subset used
/// for the "All interfaces" total and for daily accrual).
#[cfg(windows)]
fn windows_counters() -> (HashMap<String, [u64; 2]>, std::collections::HashSet<String>) {
    use std::ffi::c_void;
    use windows::Win32::NetworkManagement::IpHelper::{
        FreeMibTable, GetIfEntry2, GetIfTable2, MIB_IF_ROW2, MIB_IF_TABLE2,
    };

    fn wide_to_string(w: &[u16]) -> String {
        let end = w.iter().position(|&c| c == 0).unwrap_or(w.len());
        String::from_utf16_lossy(&w[..end]).trim().to_string()
    }

    struct Row {
        name: String,
        rx: u64,
        tx: u64,
        typ: u32,
        mac_len: u32,
    }

    let mut rows: Vec<Row> = Vec::new();
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
        let err = GetIfTable2(&mut table);
        if err.0 != 0 || table.is_null() {
            return (HashMap::new(), std::collections::HashSet::new());
        }
        let count = (*table).NumEntries as usize;
        let rows_ptr = &(*table).Table as *const MIB_IF_ROW2;
        for i in 0..count {
            let mut row: MIB_IF_ROW2 = std::ptr::read(rows_ptr.add(i));
            let _ = GetIfEntry2(std::ptr::addr_of_mut!(row));
            if row.Type == 24 {
                continue; // loopback pseudo-interface
            }
            let mut name = wide_to_string(&row.Description);
            if name.is_empty() {
                name = wide_to_string(&row.Alias);
            }
            if name.is_empty() || is_loopback(&name) {
                continue;
            }
            rows.push(Row {
                name,
                rx: row.InOctets,
                tx: row.OutOctets,
                typ: row.Type,
                mac_len: row.PhysicalAddressLength,
            });
        }
        let _ = FreeMibTable(table as *const c_void);
    }

    // Filter driver-stack clones: filter-driver layers mirror the physical
    // adapter's counters (names carry the driver tag), and numbered bindings
    // ("Adapter #2") duplicate an existing plain-named adapter.
    let all_names: std::collections::HashSet<String> =
        rows.iter().map(|r| r.name.clone()).collect();

    let mut map: HashMap<String, [u64; 2]> = HashMap::new();
    let mut physical: std::collections::HashSet<String> = std::collections::HashSet::new();
    for row in rows {
        if is_clone_name(&row.name) || is_numbered_clone(&row.name, &all_names) {
            continue;
        }
        let mut key = row.name.clone();
        if map.contains_key(&key) {
            key = format!("{} ({})", row.name, map.len());
        }
        // Physical adapters: Ethernet (6) / IEEE 802.11 (71) with a MAC address.
        if (row.typ == 6 || row.typ == 71) && row.mac_len > 0 {
            physical.insert(key.clone());
        }
        map.insert(key, [row.rx, row.tx]);
    }
    (map, physical)
}

#[cfg(windows)]
fn read_counters() -> (HashMap<String, [u64; 2]>, std::collections::HashSet<String>) {
    let (m, phys) = windows_counters();
    if m.is_empty() {
        read_counters_sysinfo()
    } else {
        (m, phys)
    }
}

#[cfg(not(windows))]
fn read_counters() -> (HashMap<String, [u64; 2]>, std::collections::HashSet<String>) {
    read_counters_sysinfo()
}

/// Windows' own per-day logged usage for today (local midnight → now),
/// summed over all connection profiles via WinRT
/// `ConnectionProfile.GetNetworkUsageAsync`. Returns (rx, tx) bytes.
#[cfg(windows)]
fn windows_today_usage() -> Option<(u64, u64)> {
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};

    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
    }
    let result = windows_today_usage_inner();
    unsafe {
        let _ = RoUninitialize();
    }
    result
}

#[cfg(windows)]
fn windows_today_usage_inner() -> Option<(u64, u64)> {
    use std::time::{Duration, Instant};
    use windows::Foundation::{AsyncStatus, DateTime};
    use windows::Networking::Connectivity::NetworkInformation;

    let now = Local::now();
    let secs_since_midnight = (now.hour() * 3600 + now.minute() * 60 + now.second()) as i64;
    let midnight_unix = now.timestamp() - secs_since_midnight;
    let to_dt = |unix: i64| DateTime {
        UniversalTime: (unix + 11_644_473_600) * 10_000_000,
    };
    let start = to_dt(midnight_unix);
    let end = to_dt(now.timestamp());

    use windows::Foundation::Collections::IVectorView;
    use windows::Networking::Connectivity::{
        ConnectionProfile, DataUsageGranularity, NetworkUsageStates, TriStates,
    };
    let profiles: IVectorView<ConnectionProfile> =
        NetworkInformation::GetConnectionProfiles().ok()?;
    let count = profiles.Size().ok()?;
    let global_deadline = Instant::now() + Duration::from_secs(8);
    let (mut rx, mut tx, mut any) = (0u64, 0u64, false);
    for i in 0..count {
        let profile = profiles.GetAt(i).ok()?;
        let op = profile
            .GetNetworkUsageAsync(
                start,
                end,
                DataUsageGranularity::Total,
                NetworkUsageStates {
                    Roaming: TriStates::DoNotCare,
                    Shared: TriStates::DoNotCare,
                },
            )
            .ok()?;
        loop {
            match op.Status() {
                Ok(AsyncStatus::Completed) => break,
                _ => {
                    if Instant::now() > global_deadline {
                        return None;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
        }
        let results = op.GetResults().ok()?;
        let n = results.Size().ok()?;
        for j in 0..n {
            let usage = results.GetAt(j).ok()?;
            rx += usage.BytesReceived().ok()?;
            tx += usage.BytesSent().ok()?;
        }
        any = true;
    }
    if any {
        Some((rx, tx))
    } else {
        None
    }
}

/// If Windows has this app marked "Disabled" in its StartupApproved list
/// (Task Manager > Startup apps), login launch is blocked regardless of the
/// Run entry. Deleting that value re-enables it (absence = approved).
/// Returns true when a blocking entry was found and removed.
fn clear_startup_block_inner() -> bool {
    #[cfg(windows)]
    {
        use std::process::Command;
        let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
        let out = Command::new("reg.exe")
            .args(["query", key, "/v", "NetMonitor"])
            .output();
        if let Ok(out) = out {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let upper = line.to_ascii_uppercase();
                if let Some(pos) = upper.find("REG_BINARY") {
                    let data = line[pos + "REG_BINARY".len()..].trim();
                    // First byte: 02 = disabled, 03 = enabled.
                    if data.len() >= 2 && data[..2].eq_ignore_ascii_case("02") {
                        let st = Command::new("reg.exe")
                            .args(["delete", key, "/v", "NetMonitor", "/f"])
                            .status();
                        return matches!(st, Ok(s) if s.success());
                    }
                }
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command]
fn clear_startup_block() -> bool {
    clear_startup_block_inner()
}

/// One-time startup seeding (background thread): retroactively load today's
/// real usage — from Windows' per-day logs where available, else from the
/// since-boot counters when the machine booted today — and re-baseline the
/// cumulative counters so missed-period traffic is never double-counted.
fn run_seed(state: &AppState) {
    // Snapshot the previous poll date BEFORE any poll updates it.
    let prev_date = {
        let inner = lock_state(&state);
        inner.persisted.last_poll_date.clone()
    };

    #[cfg(windows)]
    let win_seed = windows_today_usage();
    #[cfg(not(windows))]
    let win_seed: Option<(u64, u64)> = None;

    let (current, default_keys) = read_counters();
    let today = today_key();
    let now = Local::now();
    let secs_since_midnight = (now.hour() * 3600 + now.minute() * 60 + now.second()) as u64;

    let mut seed = win_seed;
    if seed.is_none() && booted_today(secs_since_midnight, sysinfo::System::uptime()) {
        let (mut rx, mut tx) = (0u64, 0u64);
        for (name, c) in &current {
            if default_keys.contains(name) {
                rx += c[0];
                tx += c[1];
            }
        }
        seed = Some((rx, tx));
    }

    let mut inner = lock_state(&state);
    let day = inner.persisted.days.entry(today.clone()).or_default();
    let before = (day.rx, day.tx);
    let (new_rx, new_tx) = apply_seed(day.rx, day.tx, seed);
    day.rx = new_rx;
    day.tx = new_tx;
    if (new_rx, new_tx) != before {
        inner.seed_applied_pending = true;
    }
    // Re-baseline when we have a trustworthy seed, or when the last poll was
    // on an earlier day (missed delta spans midnight — attributing it all to
    // today would corrupt the total). Same-day reopen without a seed keeps
    // the old baselines so the missed same-day delta still accrues.
    if seed.is_some() || prev_date != today {
        inner.persisted.last = current;
    }
    inner.persisted.last_poll_date = today;
    save(&inner);
    inner.seeded = true;
}

#[derive(Clone)]
struct RawConn {
    ip: String,
    port: u16,
    proto: String,
}

#[derive(Serialize, Clone)]
struct ConnEndpoint {
    ip: String,
    port: u16,
    protocol: String,
    count: u32,
}

/// Group raw connections by (ip, port, protocol), sorted by count desc, capped at 24.
fn aggregate_connections(raw: Vec<RawConn>) -> Vec<ConnEndpoint> {
    let mut map: HashMap<(String, u16, String), u32> = HashMap::new();
    for c in raw {
        *map.entry((c.ip, c.port, c.proto)).or_insert(0) += 1;
    }
    let mut out: Vec<ConnEndpoint> = map
        .into_iter()
        .map(|((ip, port, protocol), count)| ConnEndpoint {
            ip,
            port,
            protocol,
            count,
        })
        .collect();
    out.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.ip.cmp(&b.ip)));
    out.truncate(24);
    out
}

/// Live remote endpoints from the OS connection table (Windows:
/// GetExtendedTcpTable, established IPv4; Linux: /proc/net/tcp).
#[cfg(windows)]
fn raw_connections_windows() -> Vec<RawConn> {
    use windows::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_ALL,
    };
    let mut out = Vec::new();
    unsafe {
        let mut size: u32 = 0;
        let _ = GetExtendedTcpTable(None, &mut size, false, 2, TCP_TABLE_OWNER_PID_ALL, 0);
        if size == 0 {
            return out;
        }
        let mut buf = vec![0u8; size as usize];
        if GetExtendedTcpTable(Some(buf.as_mut_ptr() as *mut _), &mut size, false, 2, TCP_TABLE_OWNER_PID_ALL, 0) != 0 {
            return out;
        }
        // Table layout: u32 dwNumEntries followed by MIB_TCPROW_OWNER_PID[].
        let count = *(buf.as_ptr() as *const u32) as usize;
        let rows = buf.as_ptr().add(4) as *const MIB_TCPROW_OWNER_PID;
        for i in 0..count {
            let row = std::ptr::read(rows.add(i));
            if row.dwState != 5 || row.dwRemoteAddr == 0 {
                continue; // established only, real remote address
            }
            let b = row.dwRemoteAddr.to_le_bytes();
            let port = ((row.dwRemotePort & 0xFF) << 8) | ((row.dwRemotePort >> 8) & 0xFF);
            out.push(RawConn {
                ip: format!("{}.{}.{}.{}", b[0], b[1], b[2], b[3]),
                port: port as u16,
                proto: "TCP".into(),
            });
        }
    }
    out
}

#[cfg(target_os = "linux")]
fn raw_connections_linux() -> Vec<RawConn> {
    let mut out = Vec::new();
    if let Ok(text) = std::fs::read_to_string("/proc/net/tcp") {
        for line in text.lines().skip(1) {
            let f: Vec<&str> = line.split_whitespace().collect();
            if f.len() < 4 || f[3] != "01" {
                continue; // established only
            }
            let Some((iphex, porthex)) = f[2].split_once(':') else {
                continue;
            };
            if iphex == "00000000" {
                continue;
            }
            let Ok(ipnum) = u32::from_str_radix(iphex, 16) else {
                continue;
            };
            let b = ipnum.to_le_bytes();
            let port = u16::from_str_radix(porthex, 16).unwrap_or(0);
            out.push(RawConn {
                ip: format!("{}.{}.{}.{}", b[0], b[1], b[2], b[3]),
                port,
                proto: "TCP".into(),
            });
        }
    }
    out
}

#[tauri::command]
fn get_connections() -> Vec<ConnEndpoint> {
    #[cfg(windows)]
    let raw = raw_connections_windows();
    #[cfg(target_os = "linux")]
    let raw = raw_connections_linux();
    #[cfg(not(any(windows, target_os = "linux")))]
    let raw: Vec<RawConn> = Vec::new();
    aggregate_connections(raw)
}

#[tauri::command]
fn poll_stats(state: tauri::State<AppState>, filter: Option<String>) -> PollResult {
    let (current, default_keys) = read_counters();
    let today = today_key();
    let now = Instant::now();

    let mut inner = lock_state(&state);

    // Diff cumulative counters against the persisted baseline -> today's totals.
    // Daily accrual counts physical adapters only (the "All interfaces" set),
    // so tunnels/virtuals never double-count traffic already seen on the wire.
    // While startup seeding is pending, baselines still advance but nothing
    // is accrued (the seed replaces the missed-period delta authoritatively).
    let seeding_pending = !inner.seeded;
    let mut fresh: Vec<String> = Vec::new();
    for (name, counters) in &current {
        match inner.persisted.last.get(name) {
            Some(prev) => {
                if !seeding_pending && default_keys.contains(name) {
                    let drx = counters[0].saturating_sub(prev[0]);
                    let dtx = counters[1].saturating_sub(prev[1]);
                    let day = inner.persisted.days.entry(today.clone()).or_default();
                    day.rx = day.rx.saturating_add(drx);
                    day.tx = day.tx.saturating_add(dtx);
                }
            }
            None => fresh.push(name.clone()),
        }
    }
    inner.persisted.last_poll_date = today.clone();
    for name in fresh {
        if let Some(c) = current.get(&name).copied() {
            inner.persisted.last.insert(name, c);
        }
    }
    // Refresh baselines and drop interfaces that disappeared.
    inner.persisted.last.retain(|k, _| current.contains_key(k));
    for (name, counters) in &current {
        inner.persisted.last.insert(name.clone(), *counters);
    }

    // Selected-interface totals + instantaneous rate.
    let wanted: Option<String> = match filter.as_deref() {
        None | Some("") | Some("all") => None,
        Some(f) => Some(f.to_string()),
    };
    let (mut sel_rx, mut sel_tx) = (0u64, 0u64);
    for (name, counters) in &current {
        let include = match &wanted {
            None => default_keys.contains(name),
            Some(w) => w == name,
        };
        if include {
            sel_rx += counters[0];
            sel_tx += counters[1];
        }
    }
    let key = wanted.clone().unwrap_or_else(|| "ALL".to_string());
    let (down_bps, up_bps) = match inner.prev.get(&key) {
        Some((t, prx, ptx)) => {
            let dt = now.duration_since(*t).as_secs_f64();
            if dt >= 0.05 {
                (
                    sel_rx.saturating_sub(*prx) as f64 / dt,
                    sel_tx.saturating_sub(*ptx) as f64 / dt,
                )
            } else {
                (0.0, 0.0)
            }
        }
        None => (0.0, 0.0),
    };
    inner.prev.insert(key, (now, sel_rx, sel_tx));

    // Daily peaks + pruning (>400 days ≈ 13 months, enough for yearly stats).
    let cutoff = (Local::now() - Duration::days(400))
        .format("%Y-%m-%d")
        .to_string();
    inner.persisted.days.retain(|d, _| d.as_str() >= cutoff.as_str() || d == &today);
    {
        let day = inner.persisted.days.entry(today.clone()).or_default();
        day.peak_rx = day.peak_rx.max(down_bps as u64);
        day.peak_tx = day.peak_tx.max(up_bps as u64);
    }

    if inner.last_save.elapsed().as_secs() >= 5 {
        save(&inner);
        inner.last_save = now;
    }

    let today_stat = inner.persisted.days.get(&today).cloned().unwrap_or_default();
    let mut history: Vec<DayEntry> = inner
        .persisted
        .days
        .iter()
        .rev()
        .take(400)
        .map(|(date, s)| DayEntry {
            date: date.clone(),
            rx: s.rx,
            tx: s.tx,
            peak_rx: s.peak_rx,
            peak_tx: s.peak_tx,
            is_today: date == &today,
        })
        .collect();
    if !history.iter().any(|h| h.is_today) {
        history.insert(
            0,
            DayEntry {
                date: today.clone(),
                rx: today_stat.rx,
                tx: today_stat.tx,
                peak_rx: today_stat.peak_rx,
                peak_tx: today_stat.peak_tx,
                is_today: true,
            },
        );
    }
    let mut interfaces: Vec<String> = current.keys().cloned().collect();
    interfaces.sort();
    let interface_stats: Vec<IfaceStat> = interfaces
        .iter()
        .map(|n| {
            let c = current[n];
            IfaceStat {
                name: n.clone(),
                rx: c[0],
                tx: c[1],
            }
        })
        .collect();

    // Period totals (month / year / all retained) + quota-cycle usage. All in Rust.
    let (
        month_rx, month_tx, year_rx, year_tx, all_rx, all_tx,
        quota_used_rx, quota_used_tx, quota_total_bytes, quota_pct,
    ) = {
        let ym = &today[..7];
        let yr = &today[..4];
        let now = Local::now();
        let start_str = quota_cycle_start(now.date_naive(), inner.persisted.quota_cycle_day)
            .format("%Y-%m-%d")
            .to_string();
        let (mut m_rx, mut m_tx, mut y_rx, mut y_tx, mut a_rx, mut a_tx, mut q_rx, mut q_tx) =
            (0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
        for (date, s) in &inner.persisted.days {
            a_rx += s.rx;
            a_tx += s.tx;
            if date.starts_with(ym) {
                m_rx += s.rx;
                m_tx += s.tx;
            }
            if date.starts_with(yr) {
                y_rx += s.rx;
                y_tx += s.tx;
            }
            if date.as_str() >= start_str.as_str() && date.as_str() <= today.as_str() {
                q_rx += s.rx;
                q_tx += s.tx;
            }
        }
        let total = if inner.persisted.quota_gb > 0.0 {
            (inner.persisted.quota_gb * 1_073_741_824.0) as u64
        } else {
            0
        };
        let pct = if total > 0 {
            Some((q_rx + q_tx) as f64 / total as f64 * 100.0)
        } else {
            None
        };
        (m_rx, m_tx, y_rx, y_tx, a_rx, a_tx, q_rx, q_tx, total, pct)
    };

    PollResult {
        down_bps,
        up_bps,
        today_rx: today_stat.rx,
        today_tx: today_stat.tx,
        today_peak_rx: today_stat.peak_rx,
        today_peak_tx: today_stat.peak_tx,
        month_rx,
        month_tx,
        year_rx,
        year_tx,
        all_rx,
        all_tx,
        quota_used_rx,
        quota_used_tx,
        quota_total_bytes,
        quota_pct,
        windows_seed_applied: {
            let v = inner.seed_applied_pending;
            inner.seed_applied_pending = false;
            v
        },
        cumulative_rx: sel_rx,
        cumulative_tx: sel_tx,
        interfaces,
        interface_stats,
        history,
        today,
    }
}

#[tauri::command]
fn reset_today(state: tauri::State<AppState>) -> bool {
    let today = today_key();
    let mut inner = lock_state(&state);
    if let Some(day) = inner.persisted.days.get_mut(&today) {
        *day = DayStat::default();
    }
    // Baselines in `last` are untouched, so usage since reset counts from now.
    save(&inner);
    inner.last_save = Instant::now();
    true
}

#[tauri::command]
fn set_quota(state: tauri::State<AppState>, gb: f64, cycle_day: u32) -> bool {
    let mut inner = lock_state(&state);
    inner.persisted.quota_gb = if gb > 0.0 { gb } else { 0.0 };
    inner.persisted.quota_cycle_day = cycle_day.clamp(1, 28);
    save(&inner);
    inner.last_save = Instant::now();
    true
}

#[tauri::command]
fn request_quit(app: AppHandle) {
    quit_app(&app);
}

#[tauri::command]
fn set_click_through(app: AppHandle, enabled: bool) -> bool {
    apply_click_through(&app, enabled);
    enabled
}

fn toggle_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = if win.is_visible().unwrap_or(false) {
            win.hide().map_err(|e| e)
        } else {
            win.show().and_then(|_| win.set_focus())
        };
    }
}

fn quit_app(app: &AppHandle) {
    QUIT_REQUESTED.store(true, Ordering::SeqCst);
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(inner) = state.0.lock() {
            save(&inner);
        }
    }
    app.exit(0);
}

fn build_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);

    let show_hide = MenuItemBuilder::with_id("toggle", "Show / Hide NetMonitor")
        .build(app)?;
    let expand = MenuItemBuilder::with_id("expand", "Open panel").build(app)?;
    let dashboard = MenuItemBuilder::with_id("dashboard", "Open dashboard").build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Settings…").build(app)?;
    let autostart =
        CheckMenuItem::with_id(app, "autostart", "Auto-start with system", true, autostart_on, None::<&str>)?;
    let click_through = CheckMenuItem::with_id(
        app,
        "click_through",
        "Click-through lock (Ctrl+Alt+M)",
        true,
        CLICK_THROUGH.load(Ordering::SeqCst),
        None::<&str>,
    )?;
    if let Ok(mut slot) = CLICK_ITEM.lock() {
        *slot = Some(click_through.clone());
    }
    let reset = MenuItemBuilder::with_id("reset_today", "Reset today's counters").build(app)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit NetMonitor").build(app)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &expand,
            &dashboard,
            &settings,
            &sep1,
            &autostart,
            &click_through,
            &reset,
            &sep2,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("NetMonitor by Don PELY")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => toggle_window(app),
            "expand" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
                let _ = app.emit_to("main", "netmonitor:expand", ());
            }
            "dashboard" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
                let _ = app.emit_to("main", "netmonitor:dashboard", ());
            }
            "settings" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
                let _ = app.emit_to("main", "netmonitor:settings", ());
            }
            "autostart" => {
                let mgr = app.autolaunch();
                let on = mgr.is_enabled().unwrap_or(false);
                if on {
                    let _ = mgr.disable();
                } else {
                    let _ = mgr.enable();
                }
                let now = mgr.is_enabled().unwrap_or(false);
                if now {
                    let _ = clear_startup_block_inner();
                }
                let _ = app.emit_to("main", "netmonitor:autostart-changed", now);
            }
            "click_through" => {
                toggle_click_through(app);
            }
            "reset_today" => {
                if let Some(state) = app.try_state::<AppState>() {
                    if let Ok(mut inner) = state.0.lock() {
                        let t = today_key();
                        if let Some(day) = inner.persisted.days.get_mut(&t) {
                            *day = DayStat::default();
                        }
                        save(&inner);
                    }
                }
                let _ = app.emit_to("main", "netmonitor:stats-changed", ());
            }
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let _ = builder.build(app);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            toggle_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    use tauri_plugin_global_shortcut::ShortcutState;
                    if event.state == ShortcutState::Pressed {
                        toggle_click_through(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            // ---- persistent state ----
            let dir: PathBuf = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir());
            let _ = std::fs::create_dir_all(&dir);
            let state_path = dir.join("netmonitor-state.json");
            let persisted = load(&state_path);
            app.manage(AppState(Mutex::new(Inner {
                persisted,
                path: state_path,
                last_save: Instant::now(),
                prev: HashMap::new(),
                seeded: false,
                seed_applied_pending: false,
            })));

            // ---- window: bottom-right corner of the PRIMARY monitor ----
            // (all math in physical pixels via the window's real outer size,
            // so display scaling >100% cannot push it off-screen)
            if let Some(win) = app.get_webview_window("main") {
                // Config skipTaskbar alone did not stop the taskbar button on
                // Windows (WS_EX_APPWINDOW remained) -> two icons (taskbar +
                // tray). Force it at runtime so only the tray icon remains.
                let _ = win.set_skip_taskbar(true);
                // Tauri's skip_taskbar didn't change the bits on this Windows
                // build (verified: WS_EX_APPWINDOW stayed set), so set the
                // extended style directly: TOOLWINDOW on, APPWINDOW off.
                #[cfg(windows)]
                if let Ok(hwnd) = win.hwnd() {
                    // Raw FFI (avoids windows-crate version skew with Tauri's).
                    #[link(name = "user32")]
                    extern "system" {
                        fn GetWindowLongPtrW(h: isize, idx: i32) -> isize;
                        fn SetWindowLongPtrW(h: isize, idx: i32, val: isize) -> isize;
                        fn SetWindowPos(
                            h: isize,
                            after: isize,
                            x: i32,
                            y: i32,
                            cx: i32,
                            cy: i32,
                            flags: u32,
                        ) -> i32;
                    }
                    let raw = hwnd.0 as isize;
                    unsafe {
                        let ex = GetWindowLongPtrW(raw, -20); // GWL_EXSTYLE
                        let _ = SetWindowLongPtrW(
                            raw,
                            -20,
                            (ex | 0x80) & !0x40000, // TOOLWINDOW on, APPWINDOW off
                        );
                        // SWP_NOSIZE|NOMOVE|NOZORDER|NOACTIVATE|FRAMECHANGED
                        let _ = SetWindowPos(raw, 0, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020);
                    }
                }
                if let Ok(Some(monitor)) = app.primary_monitor() {
                    let wa = monitor.work_area();
                    if let Ok(size) = win.outer_size() {
                        let x = wa.position.x + wa.size.width as i32 - size.width as i32 - 16;
                        let y = wa.position.y + wa.size.height as i32 - size.height as i32 - 16;
                        let _ = win.set_position(PhysicalPosition::new(x, y));
                    }
                }
                // Closing the window hides to the tray; only tray "Quit" exits.
                let win_close = win.clone();
                win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        if !QUIT_REQUESTED.load(Ordering::SeqCst) {
                            api.prevent_close();
                            let _ = win_close.hide();
                        }
                    }
                });
            }

            // A tray failure must never prevent the app from starting
            // (e.g. at login in restricted sessions).
            let _ = build_tray(app.handle());

            // Retroactive today-seed from Windows' own per-day usage logs
            // (background thread; polls skip accrual until it lands).
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    if let Some(state) = handle.try_state::<AppState>() {
                        let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            run_seed(&state);
                        }));
                        if res.is_err() {
                            // Never leave accrual gated forever by a dead seed.
                            let mut inner = lock_state(&state);
                            inner.seeded = true;
                            save(&inner);
                        }
                    }
                });
            }

            // Guaranteed unlock path for click-through lock: Ctrl+Alt+M
            // toggles it from anywhere, even while the widget ignores clicks.
            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                let _ = app.global_shortcut().register("Ctrl+Alt+M");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            poll_stats,
            reset_today,
            set_click_through,
            set_quota,
            clear_startup_block,
            get_connections,
            request_quit
        ])
        .run(tauri::generate_context!())
        .expect("error while running NetMonitor");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn quota_cycle_start_within_month() {
        assert_eq!(quota_cycle_start(d(2026, 12, 11), 1), d(2026, 12, 1));
        assert_eq!(quota_cycle_start(d(2026, 12, 11), 28), d(2026, 11, 28));
    }

    #[test]
    fn quota_cycle_start_crosses_year_boundary() {
        assert_eq!(quota_cycle_start(d(2026, 1, 5), 10), d(2025, 12, 10));
        assert_eq!(quota_cycle_start(d(2026, 3, 1), 1), d(2026, 3, 1));
    }

    #[test]
    fn quota_cycle_start_clamps_day_range() {
        // 0 means "unset" -> day 1; >28 clamps to 28.
        assert_eq!(quota_cycle_start(d(2026, 5, 20), 0), d(2026, 5, 1));
        assert_eq!(quota_cycle_start(d(2026, 2, 15), 31), d(2026, 1, 28));
    }

    #[test]
    fn clone_names_are_detected() {
        assert!(is_clone_name(
            "Realtek Gaming 2.5GbE Family Controller-Npcap Packet Driver (NPCAP)-0000"
        ));
        assert!(is_clone_name(
            "WAN Miniport (IP)-WFP Native MAC Layer LightWeight Filter-0000"
        ));
        assert!(is_clone_name(
            "Hyper-V Virtual Switch Extension Adapter-Virtual Filtering Platform VMSwitch Extension-0000"
        ));
    }

    #[test]
    fn real_adapters_are_not_clones() {
        assert!(!is_clone_name("Realtek Gaming 2.5GbE Family Controller"));
        assert!(!is_clone_name(
            "Killer(TM) Wi-Fi 7 BE1750x 320MHz Wireless Network Adapter (BE200NGW)"
        ));
        assert!(!is_clone_name("Tailscale Tunnel"));
        assert!(!is_clone_name("Local Area Connection"));
    }

    #[test]
    fn numbered_clone_requires_plain_counterpart() {
        let names: HashSet<String> = ["Killer Wi-Fi".to_string()].into_iter().collect();
        assert!(is_numbered_clone("Killer Wi-Fi #2", &names));
        assert!(!is_numbered_clone("Wi-Fi Direct Virtual Adapter #2", &names));
        assert!(!is_numbered_clone("Adapter #x", &names));
        assert!(!is_numbered_clone("Killer Wi-Fi", &names));
    }

    #[test]
    fn aggregate_connections_groups_counts_and_sorts() {
        let raw = vec![
            RawConn { ip: "1.2.3.4".into(), port: 443, proto: "TCP".into() },
            RawConn { ip: "1.2.3.4".into(), port: 443, proto: "TCP".into() },
            RawConn { ip: "1.2.3.4".into(), port: 80, proto: "TCP".into() },
            RawConn { ip: "5.6.7.8".into(), port: 53, proto: "UDP".into() },
        ];
        let out = aggregate_connections(raw);
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].ip, "1.2.3.4");
        assert_eq!(out[0].port, 443);
        assert_eq!(out[0].count, 2);
        assert_eq!(out[1].count, 1);
    }

    #[test]
    fn aggregate_connections_caps_at_24() {
        let raw: Vec<RawConn> = (0..40)
            .map(|i| RawConn {
                ip: format!("10.0.0.{}", i),
                port: 443,
                proto: "TCP".into(),
            })
            .collect();
        assert_eq!(aggregate_connections(raw).len(), 24);
    }

    #[test]
    fn lock_state_recovers_from_poison() {
        use std::sync::Arc;
        let state = Arc::new(AppState(Mutex::new(Inner {
            persisted: Persisted::default(),
            path: PathBuf::from("test-state.json"),
            last_save: Instant::now(),
            prev: HashMap::new(),
            seeded: false,
            seed_applied_pending: false,
        })));
        let s2 = state.clone();
        let _ = std::thread::spawn(move || {
            let _g = s2.0.lock().unwrap();
            panic!("simulated panic while holding the lock");
        })
        .join();
        // Poisoned mutex must still be usable via lock_state.
        let guard = lock_state(&state);
        assert!(!guard.seeded);
    }

    #[test]
    fn apply_seed_takes_per_direction_max() {
        assert_eq!(apply_seed(100, 50, Some((500, 10))), (500, 50));
        assert_eq!(apply_seed(100, 50, None), (100, 50));
        assert_eq!(apply_seed(0, 0, Some((7, 9))), (7, 9));
    }

    #[test]
    fn booted_today_compares_uptime_to_midnight() {
        // 15:00 now (54000s since midnight), booted 2h ago -> today.
        assert!(booted_today(54_000, 7_200));
        // 01:00 now, booted 3h ago (yesterday 22:00) -> not today.
        assert!(!booted_today(3_600, 10_800));
        // Exactly at midnight boundary counts as today.
        assert!(booted_today(3_600, 3_600));
    }

    #[cfg(windows)]
    #[test]
    fn windows_usage_probe() {
        let r = windows_today_usage();
        eprintln!("windows_today_usage probe: {:?}", r);
        assert!(r.is_some(), "WinRT per-day usage API unavailable on this machine");
    }

    #[test]
    fn loopback_names_are_detected() {
        assert!(is_loopback("lo"));
        assert!(is_loopback("lo0"));
        assert!(is_loopback("Loopback Pseudo-Interface 1"));
        assert!(!is_loopback("Ethernet"));
        assert!(!is_loopback("Local Area Connection"));
    }
}
