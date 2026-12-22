// Pulse widget, native side.
// - watches ~/.pulse (projects.json + status/*.json) and sends a snapshot to the window
// - tray menu: show/hide, lock, start with Windows, toasts, appearance, folder, quit
// - one Windows toast per real state change (both toggles off by default)
// - glass: the window blurs the desktop wallpaper behind itself (get_wallpaper)
// - small commands for the window: open in editor, open folder, run the pulse CLI

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use base64::Engine as _;
use notify_debouncer_mini::{new_debouncer, notify::RecursiveMode};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent, Wry,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_store::StoreExt;
use tauri_plugin_window_state::{AppHandleExt as _, StateFlags};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const STORE: &str = "widget.json";
const STALE_MS: i64 = 30 * 60 * 1000;

/* ---------- files ---------- */

fn user_home() -> PathBuf {
    std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\"))
}

fn pulse_home() -> PathBuf {
    match std::env::var_os("PULSE_HOME") {
        Some(h) => PathBuf::from(h),
        None => user_home().join(".pulse"),
    }
}

fn read_json(p: &Path) -> Option<Value> {
    let text = fs::read_to_string(p).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

#[derive(Serialize, Clone)]
struct Entry {
    id: String,
    name: String,
    path: String,
    paused: bool,
    #[serde(rename = "addedAt", skip_serializing_if = "Option::is_none")]
    added_at: Option<String>,
    status: Option<Value>,
}

fn snapshot() -> Vec<Entry> {
    let home = pulse_home();
    let reg = read_json(&home.join("projects.json")).unwrap_or_else(|| json!({ "projects": [] }));
    let mut out = Vec::new();
    if let Some(list) = reg.get("projects").and_then(|v| v.as_array()) {
        for p in list {
            let id = s(p, "id");
            if id.is_empty() {
                continue;
            }
            let status = read_json(&home.join("status").join(format!("{id}.json")));
            out.push(Entry {
                name: s(p, "name"),
                path: s(p, "path"),
                paused: p.get("paused").and_then(|v| v.as_bool()).unwrap_or(false),
                added_at: p.get("addedAt").and_then(|v| v.as_str()).map(String::from),
                status,
                id,
            });
        }
    }
    out
}

/* ---------- time (ISO 8601 from Node's toISOString) ---------- */

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn parse_iso(t: &str) -> Option<i64> {
    let n = |a: usize, l: usize| -> Option<i64> { t.get(a..a + l)?.parse().ok() };
    let (y, mo, d, h, mi, se) = (n(0, 4)?, n(5, 2)?, n(8, 2)?, n(11, 2)?, n(14, 2)?, n(17, 2)?);
    let ms = if t.as_bytes().get(19) == Some(&b'.') { n(20, 3).unwrap_or(0) } else { 0 };
    let yy = if mo <= 2 { y - 1 } else { y };
    let era = (if yy >= 0 { yy } else { yy - 399 }) / 400;
    let yoe = yy - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 24 + h) * 60 + mi) * 60_000 + se * 1000 + ms)
}

/// What the card shows: paused, unknown (working but silent for 30 min) or the status state.
fn effective(e: &Entry, now: i64) -> String {
    if e.paused {
        return "paused".into();
    }
    let Some(st) = e.status.as_ref() else { return "idle".into() };
    let state = st.get("state").and_then(|v| v.as_str()).unwrap_or("idle");
    if state == "working" {
        if let Some(last) = st.get("lastEvent").and_then(|v| v.as_str()).and_then(parse_iso) {
            if now - last > STALE_MS {
                return "unknown".into();
            }
        }
    }
    state.into()
}

/* ---------- settings (tauri-plugin-store, widget.json in the app data folder) ---------- */

fn get_bool(app: &AppHandle, key: &str, default: bool) -> bool {
    app.store(STORE).ok().and_then(|st| st.get(key)).and_then(|v| v.as_bool()).unwrap_or(default)
}

fn get_str(app: &AppHandle, key: &str, default: &str) -> String {
    app.store(STORE).ok().and_then(|st| st.get(key)).and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| default.into())
}

fn set_val(app: &AppHandle, key: &str, v: Value) {
    if let Ok(st) = app.store(STORE) {
        st.set(key, v);
        let _ = st.save();
    }
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn settings_json(app: &AppHandle) -> Value {
    json!({
        "locked": get_bool(app, "locked", false),
        "pinned": get_bool(app, "pinned", false),
        "compact": get_bool(app, "compact", false),
        "shortcut": shortcut(),
        "toastWaiting": get_bool(app, "toastWaiting", false),
        "toastDone": get_bool(app, "toastDone", false),
        "appearance": get_str(app, "appearance", "system"),
        "visible": main_window(app).and_then(|w| w.is_visible().ok()).unwrap_or(true),
    })
}

/* ---------- tray ---------- */

struct Tray {
    toggle: MenuItem<Wry>,
    lock: CheckMenuItem<Wry>,
    pin: CheckMenuItem<Wry>,
    compact: CheckMenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    toast_waiting: CheckMenuItem<Wry>,
    toast_done: CheckMenuItem<Wry>,
    app_system: CheckMenuItem<Wry>,
    app_light: CheckMenuItem<Wry>,
    app_dark: CheckMenuItem<Wry>,
}

#[derive(Default)]
struct Shared {
    last: Mutex<HashMap<String, (String, bool)>>,
    primed: Mutex<bool>,
    tray: Mutex<Option<Tray>>,
}

/// Put every tray check mark and label back in line with the saved settings.
fn sync(app: &AppHandle) {
    let shared = app.state::<Shared>();
    if let Some(t) = shared.tray.lock().unwrap().as_ref() {
        let visible = main_window(app).and_then(|w| w.is_visible().ok()).unwrap_or(true);
        let _ = t.toggle.set_text(if visible { "Hide widget" } else { "Show widget" });
        let _ = t.lock.set_checked(get_bool(app, "locked", false));
        let _ = t.pin.set_checked(get_bool(app, "pinned", false));
        let _ = t.compact.set_checked(get_bool(app, "compact", false));
        let _ = t.autostart.set_checked(app.autolaunch().is_enabled().unwrap_or(false));
        let _ = t.toast_waiting.set_checked(get_bool(app, "toastWaiting", false));
        let _ = t.toast_done.set_checked(get_bool(app, "toastDone", false));
        let ap = get_str(app, "appearance", "system");
        let _ = t.app_system.set_checked(ap == "system");
        let _ = t.app_light.set_checked(ap == "light");
        let _ = t.app_dark.set_checked(ap == "dark");
    }
    let _ = app.emit("settings", settings_json(app));
}

fn apply_locked(app: &AppHandle, locked: bool) {
    set_val(app, "locked", json!(locked));
    if let Some(w) = main_window(app) {
        let _ = w.set_resizable(!locked);
    }
    sync(app);
}

/// Pinned = always on top of other windows. Unpinned = on the desktop layer, under everything.
fn apply_pinned(app: &AppHandle, pinned: bool) {
    set_val(app, "pinned", json!(pinned));
    if let Some(w) = main_window(app) {
        let _ = w.set_always_on_bottom(!pinned);
        let _ = w.set_always_on_top(pinned);
    }
    sync(app);
}

/// The global shortcut: "shortcut" in ~/.pulse/config.json, default Ctrl+Alt+P.
fn shortcut() -> String {
    read_json(&pulse_home().join("config.json"))
        .and_then(|c| c.get("shortcut").and_then(|v| v.as_str()).map(String::from))
        .unwrap_or_else(|| "Ctrl+Alt+P".into())
}

/// Shortcut pressed: bring Pulse to the front, or (when it already is) send it back.
fn on_shortcut(app: &AppHandle) {
    let Some(w) = main_window(app) else { return };
    let pinned = get_bool(app, "pinned", false);
    let in_front = w.is_visible().unwrap_or(false)
        && w.is_focused().unwrap_or(false)
        && (pinned || RAISED.load(Ordering::SeqCst));
    if !in_front {
        peek(app);
    } else if pinned {
        apply_visible(app, false);
    } else {
        lower(app, &w, true);
    }
}

fn apply_visible(app: &AppHandle, visible: bool) {
    if let Some(w) = main_window(app) {
        let _ = if visible { w.show() } else { w.hide() };
    }
    sync(app);
}

/// Lift Pulse above other windows (a click on it, the tray icon, the shortcut). It drops back
/// to the desktop layer once another window gets the focus. While "always on bottom" is on,
/// Windows keeps the widget under everything even when clicked, so that flag goes first;
/// HWND_NOTOPMOST alone never raises a normal window, so it passes through topmost once.
fn raise(app: &AppHandle, w: &WebviewWindow) {
    if get_bool(app, "pinned", false) {
        return;
    }
    RAISED.store(true, Ordering::SeqCst);
    let _ = w.set_always_on_bottom(false);
    let _ = w.set_always_on_top(true);
    let _ = w.set_always_on_top(false);
}

/// True while Pulse is lifted above other windows (see `raise`).
static RAISED: AtomicBool = AtomicBool::new(false);

/// Back to the desktop layer. `hand_off`: also give the keyboard focus to the window now on
/// top, as Alt+Esc does. Without it Pulse keeps the focus while sitting under everything, and
/// the next shortcut press or click on it would think it is still in front.
fn lower(app: &AppHandle, w: &WebviewWindow, hand_off: bool) {
    RAISED.store(false, Ordering::SeqCst);
    if get_bool(app, "pinned", false) {
        return;
    }
    let _ = w.set_always_on_bottom(true);
    if hand_off {
        focus_next(w);
    }
}

/// Activate the top-most ordinary app window that is not Pulse (the desktop when there is none).
#[cfg(windows)]
fn focus_next(w: &WebviewWindow) {
    use windows::Win32::{
        Foundation::HWND,
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
        UI::WindowsAndMessaging::{
            GetShellWindow, GetTopWindow, GetWindow, GetWindowLongW, GetWindowTextLengthW, IsIconic,
            IsWindowVisible, SetForegroundWindow, GWL_EXSTYLE, GW_HWNDNEXT, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
        },
    };
    let Ok(own) = w.hwnd() else { return };
    let own = HWND(own.0 as _);
    unsafe {
        let ordinary = |h: HWND| {
            if h == own || !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() || GetWindowTextLengthW(h) == 0 {
                return false;
            }
            let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
            if ex & (WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0) != 0 {
                return false;
            }
            // windows on other virtual desktops and suspended store apps are "cloaked"
            let mut cloaked = 0u32;
            let got = DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut _, 4);
            !(got.is_ok() && cloaked != 0)
        };
        let mut h = GetTopWindow(None).unwrap_or_default();
        while !h.is_invalid() {
            if ordinary(h) {
                let _ = SetForegroundWindow(h);
                return;
            }
            h = GetWindow(h, GW_HWNDNEXT).unwrap_or_default();
        }
        let _ = SetForegroundWindow(GetShellWindow());
    }
}

#[cfg(not(windows))]
fn focus_next(_w: &WebviewWindow) {}

/// Left-click on the tray icon (or launching Pulse again): show the widget in front of other
/// windows. It drops back to the desktop layer as soon as you click somewhere else.
fn peek(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.show();
        let _ = w.unminimize();
        raise(app, &w);
        let _ = w.set_focus();
        if get_bool(app, "pinned", false) {
            let _ = w.set_always_on_top(true);
        }
    }
    sync(app);
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "toggle" => {
            let visible = main_window(app).and_then(|w| w.is_visible().ok()).unwrap_or(true);
            if visible { apply_visible(app, false) } else { peek(app) }
            return;
        }
        "lock" => {
            apply_locked(app, !get_bool(app, "locked", false));
            return;
        }
        "pin" => {
            apply_pinned(app, !get_bool(app, "pinned", false));
            return;
        }
        "compact" => set_val(app, "compact", json!(!get_bool(app, "compact", false))),
        "autostart" => {
            let al = app.autolaunch();
            let _ = if al.is_enabled().unwrap_or(false) { al.disable() } else { al.enable() };
        }
        "toast_waiting" => set_val(app, "toastWaiting", json!(!get_bool(app, "toastWaiting", false))),
        "toast_done" => set_val(app, "toastDone", json!(!get_bool(app, "toastDone", false))),
        "app_system" => set_val(app, "appearance", json!("system")),
        "app_light" => set_val(app, "appearance", json!("light")),
        "app_dark" => set_val(app, "appearance", json!("dark")),
        "fit" => {
            if let Some(w) = main_window(app) {
                fit_window(&w, true);
            }
        }
        "folder" => {
            let _ = app.opener().open_path(pulse_home().to_string_lossy().to_string(), None::<&str>);
        }
        "quit" => app.exit(0),
        _ => {}
    }
    sync(app);
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let ap = get_str(app, "appearance", "system");
    let toggle = MenuItem::with_id(app, "toggle", "Hide widget", true, None::<&str>)?;
    let lock = CheckMenuItem::with_id(app, "lock", "Lock position", true, get_bool(app, "locked", false), None::<&str>)?;
    let pin = CheckMenuItem::with_id(app, "pin", "Always on top", true, get_bool(app, "pinned", false), None::<&str>)?;
    let compact = CheckMenuItem::with_id(app, "compact", "Compact view", true, get_bool(app, "compact", false), None::<&str>)?;
    let autostart = CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
    let toast_waiting = CheckMenuItem::with_id(app, "toast_waiting", "Toast when a project is waiting", true, get_bool(app, "toastWaiting", false), None::<&str>)?;
    let toast_done = CheckMenuItem::with_id(app, "toast_done", "Toast when a project is done", true, get_bool(app, "toastDone", false), None::<&str>)?;
    let app_system = CheckMenuItem::with_id(app, "app_system", "Match Windows", true, ap == "system", None::<&str>)?;
    let app_light = CheckMenuItem::with_id(app, "app_light", "Light", true, ap == "light", None::<&str>)?;
    let app_dark = CheckMenuItem::with_id(app, "app_dark", "Dark", true, ap == "dark", None::<&str>)?;
    let appearance = Submenu::with_items(app, "Appearance", true, &[&app_system, &app_light, &app_dark])?;
    let fit = MenuItem::with_id(app, "fit", "Fit to screen", true, None::<&str>)?;
    let folder = MenuItem::with_id(app, "folder", "Open Pulse folder", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Pulse", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&toggle, &sep1, &pin, &compact, &lock, &autostart, &toast_waiting, &toast_done, &appearance, &fit, &sep2, &folder, &quit],
    )?;

    let mut tray = TrayIconBuilder::with_id("pulse")
        .tooltip(format!("Pulse ({})", shortcut()))
        .menu(&menu)
        .show_menu_on_left_click(false) // right-click = menu
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            // left-click = open Pulse
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                peek(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    *app.state::<Shared>().tray.lock().unwrap() = Some(Tray { toggle, lock, pin, compact, autostart, toast_waiting, toast_done, app_system, app_light, app_dark });
    Ok(())
}

/* ---------- snapshot + toasts ---------- */

fn toast(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

/// One toast per real change. Never on start-up.
fn check_toasts(app: &AppHandle, entries: &[Entry]) {
    let shared = app.state::<Shared>();
    let mut last = shared.last.lock().unwrap();
    let mut primed = shared.primed.lock().unwrap();
    let (tw, td) = (get_bool(app, "toastWaiting", false), get_bool(app, "toastDone", false));
    let now = now_ms();
    for e in entries {
        let eff = effective(e, now);
        let st = e.status.as_ref();
        let reached = st.and_then(|v| v.pointer("/progress/computed/reached")).and_then(|v| v.as_bool()).unwrap_or(false);
        if *primed {
            if let Some((prev, prev_reached)) = last.get(&e.id) {
                let goal = st.and_then(|v| v.pointer("/progress/goal")).and_then(|v| v.as_str()).unwrap_or("");
                if reached && !prev_reached && td {
                    toast(app, &format!("{} reached its goal", e.name), &format!("{goal} · all steps done"));
                } else if &eff != prev {
                    if eff == "waiting" && tw {
                        let reason = st.and_then(|v| v.get("reason")).and_then(|v| v.as_str()).unwrap_or("Claude needs you");
                        toast(app, &format!("{} needs you", e.name), reason);
                    } else if eff == "done" && td {
                        let c = st.and_then(|v| v.pointer("/progress/computed"));
                        let body = match c {
                            Some(c) if c.get("total").and_then(|v| v.as_i64()).unwrap_or(0) > 0 => format!(
                                "Step {} of {} · {}%",
                                c.get("current").and_then(|v| v.as_i64()).unwrap_or(0) + 1,
                                c.get("total").and_then(|v| v.as_i64()).unwrap_or(0),
                                c.get("percent").and_then(|v| v.as_i64()).unwrap_or(0)
                            ),
                            _ => "Claude finished its turn".into(),
                        };
                        toast(app, &format!("{} is done", e.name), &body);
                    }
                }
            }
        }
        last.insert(e.id.clone(), (eff, reached));
    }
    *primed = true;
}

fn refresh(app: &AppHandle) {
    let entries = snapshot();
    check_toasts(app, &entries);
    let waiting = entries.iter().filter(|e| effective(e, now_ms()) == "waiting").count();
    if let Some(tray) = app.tray_by_id("pulse") {
        let tip = if waiting > 0 { format!("Pulse · {waiting} need{} you", if waiting > 1 { "" } else { "s" }) } else { format!("Pulse ({})", shortcut()) };
        let _ = tray.set_tooltip(Some(tip));
    }
    let _ = app.emit("snapshot", &entries);
}

/// Watch ~/.pulse and ~/.pulse/status; refresh on any change (200 ms debounce) and every 30 s.
fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let home = pulse_home();
        let status = home.join("status");
        let _ = fs::create_dir_all(&status);
        let (tx, rx) = mpsc::channel();
        let mut debouncer = match new_debouncer(Duration::from_millis(200), tx) {
            Ok(d) => d,
            Err(_) => loop {
                refresh(&app); // no file events available: poll
                std::thread::sleep(Duration::from_secs(2));
            },
        };
        let _ = debouncer.watcher().watch(&home, RecursiveMode::NonRecursive);
        let _ = debouncer.watcher().watch(&status, RecursiveMode::NonRecursive);
        refresh(&app);
        loop {
            match rx.recv_timeout(Duration::from_secs(30)) {
                Ok(_) | Err(mpsc::RecvTimeoutError::Timeout) => refresh(&app),
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}

/* ---------- editors ---------- */

/// (command on PATH = id, name, link scheme the app registers with Windows)
const EDITORS: [(&str, &str, &str); 5] = [
    ("code", "VS Code", "vscode"),
    ("cursor", "Cursor", "cursor"),
    ("windsurf", "Windsurf", "windsurf"),
    ("codium", "VSCodium", "vscodium"),
    ("zed", "Zed", "zed"),
];

fn on_path(cmd: &str) -> bool {
    std::env::var_os("PATH").map_or(false, |p| {
        std::env::split_paths(&p).any(|d| d.join(format!("{cmd}.cmd")).is_file() || d.join(format!("{cmd}.exe")).is_file())
    })
}

/// What Windows knows about the app that opens `<scheme>://` links; None when no app does.
#[cfg(windows)]
fn link_app(scheme: &str, what: windows::Win32::UI::Shell::ASSOCSTR) -> Option<String> {
    use windows::{core::{HSTRING, PCWSTR, PWSTR}, Win32::UI::Shell::{AssocQueryStringW, ASSOCF_IS_PROTOCOL}};
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    let r = unsafe {
        AssocQueryStringW(ASSOCF_IS_PROTOCOL, what, &HSTRING::from(scheme), PCWSTR::null(), Some(PWSTR(buf.as_mut_ptr())), &mut len)
    };
    let text = String::from_utf16_lossy(&buf[..buf.iter().position(|c| *c == 0).unwrap_or(0)]);
    (r.is_ok() && !text.is_empty()).then_some(text)
}

/// The editor's .exe, for installs that did not add their command to PATH.
fn editor_exe(scheme: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    return link_app(scheme, windows::Win32::UI::Shell::ASSOCSTR_EXECUTABLE).map(PathBuf::from).filter(|p| p.is_file());
    #[cfg(not(windows))]
    None
}

/// Claude Desktop opens `claude://` links. (A leftover registry key without an app does not count.)
fn has_claude_desktop() -> bool {
    #[cfg(windows)]
    return link_app("claude", windows::Win32::UI::Shell::ASSOCSTR_FRIENDLYAPPNAME).is_some();
    #[cfg(not(windows))]
    false
}

/// The apps on this PC that can open a project: only these are offered in the card menu.
#[tauri::command(async)]
fn get_editors() -> Vec<Value> {
    let mut list = Vec::new();
    if has_claude_desktop() {
        list.push(json!({ "id": "claude", "name": "Claude" }));
    }
    list.extend(
        EDITORS.iter().filter(|(cmd, _, scheme)| on_path(cmd) || editor_exe(scheme).is_some()).map(|(cmd, name, _)| json!({ "id": cmd, "name": name })),
    );
    list
}

fn url_encode(s: &str) -> String {
    s.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect()
}

/* ---------- commands for the window ---------- */

#[tauri::command]
fn get_snapshot() -> Vec<Entry> {
    snapshot()
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Value {
    settings_json(&app)
}

#[tauri::command]
fn set_locked(app: AppHandle, locked: bool) {
    apply_locked(&app, locked);
}

#[tauri::command]
fn set_pinned(app: AppHandle, pinned: bool) {
    apply_pinned(&app, pinned);
}

#[tauri::command]
fn set_compact(app: AppHandle, compact: bool) {
    set_val(&app, "compact", json!(compact));
    sync(&app);
}

#[tauri::command]
fn set_visible(app: AppHandle, visible: bool) {
    apply_visible(&app, visible);
}

/// Open the project in Claude Desktop (its Code tab) or in one of EDITORS, without a console window.
#[tauri::command(async)]
fn open_in_editor(app: AppHandle, path: String, editor: String) -> Result<(), String> {
    if editor == "claude" {
        return app.opener().open_url(format!("claude://code/new?folder={}", url_encode(&path)), None::<&str>).map_err(|e| e.to_string());
    }
    let Some((cmd_name, label, scheme)) = EDITORS.iter().find(|(c, _, _)| *c == editor) else {
        return Err(format!("Unknown editor: {editor}"));
    };
    let mut cmd;
    if on_path(cmd_name) {
        cmd = Command::new("cmd");
        #[cfg(windows)]
        cmd.raw_arg(format!("/C {} \"{}\"", cmd_name, path.replace('"', "")));
    } else {
        cmd = Command::new(editor_exe(scheme).ok_or(format!("{label} was not found"))?);
        cmd.arg(&path);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn().map(|_| ()).map_err(|e| format!("Could not start {label}: {e}"))
}

#[tauri::command(async)]
fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

/// Node.js: the usual folder, then PATH, then the PATH saved in the registry. That last one matters
/// when Node was installed while Pulse was already running, because Pulse still has the old PATH.
fn find_node() -> Option<PathBuf> {
    let default = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
    if default.is_file() {
        return Some(default);
    }
    let mut paths: Vec<std::ffi::OsString> = std::env::var_os("PATH").into_iter().collect();
    #[cfg(windows)]
    {
        use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, RegKey};
        for (root, key) in [
            (HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (HKEY_CURRENT_USER, "Environment"),
        ] {
            if let Ok(p) = RegKey::predef(root).open_subkey(key).and_then(|k| k.get_value::<String, _>("Path")) {
                paths.push(p.into());
            }
        }
    }
    paths.iter().flat_map(std::env::split_paths).map(|d| d.join("node.exe")).find(|p| p.is_file())
}

fn node_exe() -> PathBuf {
    find_node().unwrap_or_else(|| PathBuf::from("node"))
}

/* ---------- connecting to Claude Code ---------- */

/// Run the packed `pulse.js setup <args>` (see cli/lib/setup.js). {"node": null} = Node.js was not found.
fn run_setup(args: &[&str]) -> Result<Value, String> {
    let Some(node) = find_node() else { return Ok(json!({ "node": null })) };
    let script = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| d.join("setup").join("cli").join("pulse.js")))
        .ok_or("Pulse could not find its own folder")?;
    let mut cmd = Command::new(node);
    cmd.arg(script).arg("setup").args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().map_err(|e| format!("Could not run Node.js: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().trim_start_matches("pulse: ").to_string());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}

/// At start: also brings the installed files up to this version when Pulse is already connected.
#[tauri::command(async)]
fn setup_state() -> Result<Value, String> {
    run_setup(&["--sync"])
}

#[tauri::command(async)]
fn setup_connect() -> Result<Value, String> {
    run_setup(&["--connect"])
}

#[tauri::command(async)]
fn open_node_site(app: AppHandle) -> Result<(), String> {
    app.opener().open_url("https://nodejs.org/en/download", None::<&str>).map_err(|e| e.to_string())
}

/// Run `node ~/.pulse/pulse.js <args>` so all registry logic stays in one place.
#[tauri::command(async)]
fn pulse_cli(args: Vec<String>) -> Result<String, String> {
    let mut cmd = Command::new(node_exe());
    cmd.arg(pulse_home().join("pulse.js")).args(&args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().map_err(|e| format!("Could not run node: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().trim_start_matches("pulse: ").to_string())
    }
}

/// The desktop wallpaper as a data URL, so the window can show it blurred behind itself.
#[tauri::command(async)]
fn get_wallpaper() -> Option<Value> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let desk = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Control Panel\\Desktop").ok()?;
        let file: String = desk.get_value("WallPaper").ok()?;
        let style: String = desk.get_value("WallpaperStyle").unwrap_or_else(|_| "10".into());
        let bytes = fs::read(&file).ok()?;
        if bytes.is_empty() || bytes.len() > 40_000_000 {
            return None;
        }
        let mime = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
            "image/png"
        } else if bytes.starts_with(b"BM") {
            "image/bmp"
        } else {
            "image/jpeg"
        };
        let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
        return Some(json!({ "dataUrl": format!("data:{mime};base64,{data}"), "style": style }));
    }
    #[allow(unreachable_code)]
    None
}

/* ---------- window placement ---------- */

/// Keep the widget inside the screen area above the taskbar.
/// reset = first run or "Fit to screen": top right, from 16 px below the top down to 16 px above the taskbar.
fn fit_window(w: &WebviewWindow, reset: bool) {
    let Ok(Some(m)) = w.current_monitor().or_else(|_| w.primary_monitor()) else { return };
    let k = m.scale_factor();
    let wa = *m.work_area();
    let (ax, ay, aw, ah) = (wa.position.x, wa.position.y, wa.size.width as i32, wa.size.height as i32);
    let gap = (16.0 * k) as i32;
    let min_h = (380.0 * k) as i32;
    let (mut x, mut y, mut width, mut height) = match (w.outer_position(), w.outer_size()) {
        (Ok(p), Ok(sz)) => (p.x, p.y, sz.width as i32, sz.height as i32),
        _ => (ax, ay, (352.0 * k) as i32, ah),
    };
    if reset {
        width = (352.0 * k) as i32;
        height = ah - 2 * gap;
        x = ax + aw - width - gap;
        y = ay + gap;
    }
    height = height.min(ah - 2 * gap).max(min_h.min(ah));
    x = x.clamp(ax, (ax + aw - width).max(ax));
    y = y.clamp(ay, (ay + ah - height).max(ay));
    let changed_size = reset || w.outer_size().map_or(true, |s| s.height as i32 != height || s.width as i32 != width);
    let changed_pos = reset || w.outer_position().map_or(true, |p| p.x != x || p.y != y);
    if changed_size {
        let _ = w.set_size(PhysicalSize::new(width as u32, height as u32));
    }
    if changed_pos {
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
}

/* ---------- app ---------- */

pub fn run() {
    // the uninstaller runs `pulse.exe --disconnect [--purge]`: undo the Claude Code changes and exit
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--disconnect") {
        let purge = args.iter().any(|a| a == "--purge");
        let ok = run_setup(if purge { &["--remove", "--purge"] } else { &["--remove"] }).is_ok();
        std::process::exit(if ok { 0 } else { 1 });
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            peek(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE)
                .build(),
        )
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        on_shortcut(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .manage(Shared::default())
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            get_settings,
            set_locked,
            set_pinned,
            set_compact,
            set_visible,
            open_in_editor,
            get_editors,
            get_wallpaper,
            open_folder,
            pulse_cli,
            setup_state,
            setup_connect,
            open_node_site,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            build_tray(&handle)?;
            // a shortcut another app already uses just stays unregistered; Pulse still works
            let _ = handle.global_shortcut().register(shortcut().as_str());
            if let Some(w) = main_window(&handle) {
                if std::env::var_os("PULSE_DEBUG_FRONT").is_some() {
                    let _ = w.set_always_on_bottom(false);
                }
                let first = !get_bool(&handle, "placed", false);
                fit_window(&w, first);
                if first {
                    set_val(&handle, "placed", json!(true));
                }
                if get_bool(&handle, "pinned", false) {
                    let _ = w.set_always_on_bottom(false);
                    let _ = w.set_always_on_top(true);
                }
                // the saved size is restored after start-up: check the fit once more a moment later
                let (h3, w3) = (handle.clone(), w.clone());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(600));
                    let _ = h3.run_on_main_thread(move || fit_window(&w3, false));
                });
                let _ = w.set_resizable(!get_bool(&handle, "locked", false));
                let h2 = handle.clone();
                let w2 = w.clone();
                w.on_window_event(move |event| match event {
                    // Alt+F4 hides the widget to the tray instead of quitting
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        apply_visible(&h2, false);
                    }
                    // a widget is never maximized (Win+Up, a title-bar double-click, ...)
                    // after a peek, go back to the desktop layer once you click elsewhere
                    // keep position and size saved, so an update or a crash never loses them
                    WindowEvent::Moved(_) => {
                        let _ = h2.save_window_state(StateFlags::POSITION | StateFlags::SIZE);
                    }
                    // a click on the widget brings it in front of the other windows
                    WindowEvent::Focused(true) => raise(&h2, &w2),
                    WindowEvent::Focused(false) => {
                        let _ = h2.save_window_state(StateFlags::POSITION | StateFlags::SIZE);
                        if std::env::var_os("PULSE_DEBUG_FRONT").is_none() {
                            lower(&h2, &w2, false);
                        }
                    }
                    WindowEvent::Resized(_) => {
                        if w2.is_maximized().unwrap_or(false) {
                            let _ = w2.unmaximize();
                        } else {
                            fit_window(&w2, false); // never below the taskbar
                            let _ = h2.save_window_state(StateFlags::POSITION | StateFlags::SIZE);
                        }
                    }
                    _ => {}
                });
            }
            start_watcher(handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Pulse");
}
