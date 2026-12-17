// Windows on screen, the monitors they're on, and which app they belong to.
use crate::logic::{app_matches, hands_off, main_window, Rect, Win};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::core::{BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, POINT, RECT, TRUE, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, HDC, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{
    AttachThreadInput, GetCurrentProcess, GetCurrentThreadId, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_MENU};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumChildWindows, EnumWindows, GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, IsZoomed, MoveWindow, PostMessageW, SetForegroundWindow, SetWindowPos, ShowWindow,
    GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_MAXIMIZE, SW_MINIMIZE, SW_RESTORE, WM_CLOSE, WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST,
};

pub fn hwnd(id: i64) -> HWND {
    HWND(id as isize as *mut c_void)
}

// ---------- monitors and units ----------
// Screen points here are physical pixels divided by the scale of the monitor they're on: the units the overlays use
// (an overlay's origin is its monitor's position ÷ that monitor's scale, see safe_js in src/main.rs).
// Every window and screen capture ALSO carries exact physical pixels `boundsPx: [L, T, W, H]` for bijective mixed-DPI overlays!

#[derive(Clone, Copy)]
pub struct Mon {
    pub px: RECT,
    pub work: RECT,
    pub scale: f64,
    pub primary: bool,
}

impl Mon {
    pub fn pt(&self) -> Rect {
        let s = self.scale;
        Rect::new(self.px.left as f64 / s, self.px.top as f64 / s, (self.px.right - self.px.left) as f64 / s, (self.px.bottom - self.px.top) as f64 / s)
    }
    pub fn px_arr(&self) -> [i32; 4] {
        [self.px.left, self.px.top, self.px.right - self.px.left, self.px.bottom - self.px.top]
    }
    pub fn work_arr(&self) -> [i32; 4] {
        [self.work.left, self.work.top, self.work.right - self.work.left, self.work.bottom - self.work.top]
    }
}

fn mon_info(h: HMONITOR) -> Option<Mon> {
    let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    if !unsafe { GetMonitorInfoW(h, &mut mi) }.as_bool() {
        return None;
    }
    let (mut dx, mut dy) = (96u32, 96u32);
    let _ = unsafe { GetDpiForMonitor(h, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) };
    Some(Mon { px: mi.rcMonitor, work: mi.rcWork, scale: dx.max(48) as f64 / 96.0, primary: mi.dwFlags & 1 != 0 })
}

pub fn monitors() -> Vec<Mon> {
    unsafe extern "system" fn cb(h: HMONITOR, _: HDC, _: *mut RECT, l: LPARAM) -> BOOL {
        unsafe { (*(l.0 as *mut Vec<HMONITOR>)).push(h) };
        TRUE
    }
    let mut hs: Vec<HMONITOR> = vec![];
    let _ = unsafe { EnumDisplayMonitors(None, None, Some(cb), LPARAM(&mut hs as *mut _ as isize)) };
    hs.into_iter().filter_map(mon_info).collect()
}

/// Monitors sorted deterministically left-to-right, top-to-bottom so screen:1, screen:2, screen:3 stay consistent.
pub fn monitors_sorted() -> Vec<Mon> {
    let mut ms = monitors();
    ms.sort_by_key(|m| (m.px.left, m.px.top));
    ms
}

pub fn primary() -> Mon {
    monitors().into_iter().find(|m| m.primary).unwrap_or(Mon {
        px: RECT { left: 0, top: 0, right: 1920, bottom: 1080 },
        work: RECT { left: 0, top: 0, right: 1920, bottom: 1040 },
        scale: 1.0,
        primary: true,
    })
}

pub fn monitor_at_px(x: i32, y: i32) -> Mon {
    mon_info(unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) }).unwrap_or_else(primary)
}

pub fn monitor_at_cursor() -> Mon {
    let mut pt = POINT::default();
    if unsafe { GetCursorPos(&mut pt) }.is_ok() {
        monitor_at_px(pt.x, pt.y)
    } else {
        primary()
    }
}

/// Resolve screen spec: "screen" (primary), "screen:front" (active window or cursor monitor),
/// "screen:cursor", or 1-indexed "screen:1", "screen:2", "screen:3". Returns (1-based monitorId, Mon).
pub fn monitor_by_spec(spec: &str) -> Option<(usize, Mon)> {
    let ms = monitors_sorted();
    if ms.is_empty() {
        return Some((1, primary()));
    }
    let find_id = |target: Mon| {
        ms.iter()
            .position(|m| m.px.left == target.px.left && m.px.top == target.px.top)
            .map(|i| i + 1)
            .unwrap_or(1)
    };
    if spec == "screen" {
        let p = primary();
        return Some((find_id(p), p));
    }
    if spec == "screen:cursor" {
        let m = monitor_at_cursor();
        return Some((find_id(m), m));
    }
    if spec == "screen:front" {
        let m = resolve("front")
            .map(|w| monitor_at_px(w.px[0] + w.px[2] / 2, w.px[1] + w.px[3] / 2))
            .unwrap_or_else(monitor_at_cursor);
        return Some((find_id(m), m));
    }
    if let Some(n) = spec.strip_prefix("screen:").and_then(|s| s.parse::<usize>().ok()) {
        if n >= 1 && n <= ms.len() {
            return Some((n, ms[n - 1]));
        }
    }
    None
}

/// Virtual desktop union across all monitors in physical pixels (for "screen:all").
pub fn all_monitors_bounds_px() -> RECT {
    let ms = monitors();
    if ms.is_empty() {
        return primary().px;
    }
    let mut r = ms[0].px;
    for m in ms.iter().skip(1) {
        r.left = r.left.min(m.px.left);
        r.top = r.top.min(m.px.top);
        r.right = r.right.max(m.px.right);
        r.bottom = r.bottom.max(m.px.bottom);
    }
    r
}

pub fn scale_at_px(x: i32, y: i32) -> f64 {
    mon_info(unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) }).map_or(1.0, |m| m.scale)
}

/// A physical-pixel rect in screen points (by the monitor its middle is on).
pub fn px_to_pt(r: RECT) -> Rect {
    let s = scale_at_px((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    Rect::new(r.left as f64 / s, r.top as f64 / s, (r.right - r.left) as f64 / s, (r.bottom - r.top) as f64 / s)
}

/// The monitor a screen point is on (or the nearest one).
fn mon_at_pt(x: f64, y: f64) -> Mon {
    let ms = monitors();
    let d = |m: &Mon| {
        let r = m.pt();
        let dx = (r.x - x).max(0.0).max(x - r.max_x());
        let dy = (r.y - y).max(0.0).max(y - r.max_y());
        dx.hypot(dy)
    };
    ms.into_iter().min_by(|a, b| d(a).total_cmp(&d(b))).unwrap_or_else(primary)
}

pub fn pt_to_px(x: f64, y: f64) -> (i32, i32) {
    let s = mon_at_pt(x, y).scale;
    ((x * s).round() as i32, (y * s).round() as i32)
}

pub fn rect_to_px(r: Rect) -> RECT {
    let s = mon_at_pt(r.mid_x(), r.mid_y()).scale;
    RECT { left: (r.x * s).round() as i32, top: (r.y * s).round() as i32, right: (r.max_x() * s).round() as i32, bottom: (r.max_y() * s).round() as i32 }
}

// ---------- processes ----------

pub fn exe_path(pid: u32) -> Option<String> {
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = [0u16; 1024];
    let mut n = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut n) }.is_ok();
    let _ = unsafe { CloseHandle(h) };
    ok.then(|| String::from_utf16_lossy(&buf[..n as usize]))
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

/// The program's own name (its FileDescription: "Notepad", "Google Chrome"), if it has one.
fn file_description(path: &str) -> Option<String> {
    let p = wide(path);
    let size = unsafe { GetFileVersionInfoSizeW(PCWSTR(p.as_ptr()), None) };
    if size == 0 {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    unsafe { GetFileVersionInfoW(PCWSTR(p.as_ptr()), None, size, data.as_mut_ptr() as *mut c_void) }.ok()?;
    let query = |sub: &str| -> Option<(*const u8, u32)> {
        let s = wide(sub);
        let (mut ptr, mut len) = (std::ptr::null_mut::<c_void>(), 0u32);
        unsafe { VerQueryValueW(data.as_ptr() as *const c_void, PCWSTR(s.as_ptr()), &mut ptr, &mut len) }.as_bool().then_some((ptr as *const u8, len))
    };
    let mut langs = vec![];
    if let Some((ptr, len)) = query("\\VarFileInfo\\Translation") {
        for i in 0..(len as usize / 4) {
            let (lang, cp) = unsafe { (*(ptr as *const u16).add(i * 2), *(ptr as *const u16).add(i * 2 + 1)) };
            langs.push(format!("{lang:04x}{cp:04x}"));
        }
    }
    langs.extend(["040904b0".into(), "040904e4".into(), "04090000".into()]);
    for l in langs {
        if let Some((ptr, len)) = query(&format!("\\StringFileInfo\\{l}\\FileDescription")) {
            if len > 1 {
                let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(ptr as *const u16, len as usize - 1) });
                let s = s.trim_matches(char::from(0)).trim().to_string();
                if !s.is_empty() {
                    return Some(s);
                }
            }
        }
    }
    None
}

/// (app name, program file name without .exe) for a process, cached with 15s TTL (prevents stale PID reuse in --daemon).
pub fn proc_names(pid: u32) -> (String, String) {
    static CACHE: OnceLock<Mutex<HashMap<u32, (Instant, (String, String))>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let now = Instant::now();
    {
        let map = cache.lock().unwrap();
        if let Some((ts, v)) = map.get(&pid) {
            if now.duration_since(*ts) < Duration::from_secs(15) {
                return v.clone();
            }
        }
    }
    let path = exe_path(pid).unwrap_or_default();
    let file = path.rsplit(['\\', '/']).next().unwrap_or("").to_string();
    let exe = file.strip_suffix(".exe").or_else(|| file.strip_suffix(".EXE")).unwrap_or(&file).to_string();
    let app = file_description(&path).filter(|d| !d.eq_ignore_ascii_case(&file)).unwrap_or_else(|| exe.clone());
    let v = (if app.is_empty() { "?".into() } else { app }, exe);
    let mut map = cache.lock().unwrap();
    if map.len() >= 256 {
        map.retain(|_, (ts, _)| now.duration_since(*ts) < Duration::from_secs(15));
        if map.len() >= 256 {
            map.clear();
        }
    }
    map.insert(pid, (now, v.clone()));
    v
}

pub fn parent_pid(pid: u32) -> Option<u32> {
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }.ok()?;
    let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut found = None;
    if unsafe { Process32FirstW(snap, &mut e) }.is_ok() {
        loop {
            if e.th32ProcessID == pid {
                found = Some(e.th32ParentProcessID);
                break;
            }
            if unsafe { Process32NextW(snap, &mut e) }.is_err() {
                break;
            }
        }
    }
    let _ = unsafe { CloseHandle(snap) };
    found
}

fn token_elevated(process: HANDLE) -> Option<bool> {
    let mut tok = HANDLE::default();
    unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut tok) }.ok()?;
    let mut el = TOKEN_ELEVATION::default();
    let mut n = 0u32;
    let ok = unsafe { GetTokenInformation(tok, TokenElevation, Some(&mut el as *mut _ as *mut c_void), std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut n) }.is_ok();
    let _ = unsafe { CloseHandle(tok) };
    ok.then_some(el.TokenIsElevated != 0)
}

/// The app runs as administrator and this helper doesn't: Windows drops input sent to it (UIPI).
pub fn elevated_above_me(pid: u32) -> bool {
    if token_elevated(unsafe { GetCurrentProcess() }) == Some(true) {
        return false;
    }
    let Ok(h) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else { return false };
    let el = token_elevated(h);
    let _ = unsafe { CloseHandle(h) };
    el == Some(true)
}

/// Never point at Roamies / Pradip JARVIS itself (its overlay windows cover every screen).
pub fn is_roamies(pid: u32, exe: &str) -> bool {
    static ME: OnceLock<(u32, Option<u32>)> = OnceLock::new();
    let (me, parent) = *ME.get_or_init(|| {
        let me = std::process::id();
        (me, parent_pid(me))
    });
    let low = exe.to_lowercase();
    pid == me || Some(pid) == parent || matches!(low.as_str(), "roamies" | "roamies-voice" | "roamies-hands" | "pradip-jarvis" | "jarvis")
}

// ---------- windows ----------

fn text_of(h: HWND) -> String {
    let mut b = [0u16; 512];
    let n = unsafe { GetWindowTextW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub fn class_of(h: HWND) -> String {
    let mut b = [0u16; 256];
    let n = unsafe { GetClassNameW(h, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}

pub fn pid_of(h: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    pid
}

fn cloaked(h: HWND) -> bool {
    let mut c = 0u32;
    unsafe { DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut c as *mut _ as *mut c_void, 4) }.is_ok() && c != 0
}

/// The window's visible frame in physical pixels (without the invisible resize border).
pub fn frame_px(h: HWND) -> RECT {
    let mut r = RECT::default();
    if unsafe { DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as *mut c_void, std::mem::size_of::<RECT>() as u32) }.is_err() {
        let _ = unsafe { GetWindowRect(h, &mut r) };
    }
    r
}

pub fn window_rect_px(h: HWND) -> RECT {
    let mut r = RECT::default();
    let _ = unsafe { GetWindowRect(h, &mut r) };
    r
}

/// Store apps sit in an ApplicationFrameHost window; the app's own process owns a child of it.
fn real_pid(h: HWND, pid: u32) -> u32 {
    unsafe extern "system" fn cb(c: HWND, l: LPARAM) -> BOOL {
        let st = unsafe { &mut *(l.0 as *mut (u32, u32)) };
        let p = pid_of(c);
        if p != st.0 {
            st.1 = p;
            return BOOL(0);
        }
        TRUE
    }
    let mut st = (pid, pid);
    let _ = unsafe { EnumChildWindows(Some(h), Some(cb), LPARAM(&mut st as *mut _ as isize)) };
    st.1
}

fn top_level() -> Vec<HWND> {
    unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> BOOL {
        unsafe { (*(l.0 as *mut Vec<HWND>)).push(h) };
        TRUE
    }
    let mut v: Vec<HWND> = vec![];
    let _ = unsafe { EnumWindows(Some(cb), LPARAM(&mut v as *mut _ as isize)) };
    v
}

const SHELL: &[&str] = &["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow", "Windows.UI.Core.CoreWindow", "XamlExplorerHostIslandWindow"];

fn win_of(h: HWND, min: bool) -> Option<Win> {
    unsafe {
        if !IsWindowVisible(h).as_bool() || (!min && IsIconic(h).as_bool()) || cloaked(h) {
            return None;
        }
        if GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0 {
            return None;
        }
    }
    let class = class_of(h);
    if SHELL.contains(&class.as_str()) {
        return None;
    }
    let fr = frame_px(h);
    let r = px_to_pt(fr);
    if !min && (r.w <= 80.0 || r.h <= 60.0) {
        return None;
    }
    let mut pid = pid_of(h);
    let title = text_of(h);
    if class == "ApplicationFrameWindow" {
        pid = real_pid(h, pid);
    }
    let (mut app, exe) = proc_names(pid);
    if is_roamies(pid, &exe) {
        return None;
    }
    if exe.eq_ignore_ascii_case("ApplicationFrameHost") && !title.is_empty() {
        app = title.clone();
    }
    let px = [fr.left, fr.top, fr.right - fr.left, fr.bottom - fr.top];
    Some(Win { id: h.0 as isize as i64, pid, app, exe, title, r, px })
}

/// Visible app windows, front to back.
pub fn windows() -> Vec<Win> {
    top_level().into_iter().filter_map(|h| win_of(h, false)).collect()
}

/// Every top-level window of a process that's showing (menus, pop-ups and small ones too), front to back.
pub fn popups_of(pid: u32) -> Vec<HWND> {
    top_level().into_iter().filter(|&h| unsafe { IsWindowVisible(h).as_bool() } && !cloaked(h) && pid_of(h) == pid).collect()
}

pub fn front_hwnd() -> HWND {
    unsafe { GetForegroundWindow() }
}

/// The app in front (its process), unless that's Roamies.
pub fn front_pid() -> Option<u32> {
    let h = front_hwnd();
    if h.0.is_null() {
        return None;
    }
    let mut pid = pid_of(h);
    if class_of(h) == "ApplicationFrameWindow" {
        pid = real_pid(h, pid);
    }
    let (_, exe) = proc_names(pid);
    (!is_roamies(pid, &exe)).then_some(pid)
}

pub fn front_hands_off() -> Option<&'static str> {
    let h = front_hwnd();
    if h.0.is_null() {
        return None;
    }
    let mut pid = pid_of(h);
    if class_of(h) == "ApplicationFrameWindow" {
        pid = real_pid(h, pid);
    }
    hands_off(&proc_names(pid).1)
}

pub fn win_info(w: &Win) -> Value {
    let mut info = json!({ "id": w.id, "app": w.app, "title": w.title, "bounds": w.r.ints(), "boundsPx": w.px });
    if elevated_above_me(w.pid) {
        info["elevated"] = true.into();
    }
    info
}

pub fn no_window(target: &str) -> String {
    format!("No matching window is open{}.", target.strip_prefix("app:").map(|n| format!(" for {n}")).unwrap_or_default())
}

/// A target to a window. "front" = the frontmost app that isn't Roamies.
pub fn resolve(target: &str) -> Option<Win> {
    let all = windows();
    if target == "front" {
        if let Some(pid) = front_pid() {
            let mine: Vec<Win> = all.iter().filter(|w| w.pid == pid).cloned().collect();
            if let Some(w) = main_window(&mine) {
                return Some(w.clone());
            }
        }
        return all.into_iter().next();
    }
    if let Some(id) = target.strip_prefix("window:").and_then(|s| s.parse::<i64>().ok()) {
        return all.into_iter().find(|w| w.id == id);
    }
    let name = target.strip_prefix("app:")?;
    let mine: Vec<Win> = all.iter().filter(|w| app_matches(&w.app, &w.exe, name)).cloned().collect();
    if let Some(w) = main_window(&mine) {
        return Some(w.clone());
    }
    // Running but minimised: bring it back and look again.
    let h = top_level().into_iter().find(|&h| unsafe { IsIconic(h).as_bool() } && win_of(h, true).is_some_and(|w| app_matches(&w.app, &w.exe, name)))?;
    let pid = win_of(h, true)?.pid;
    unsafe {
        let _ = ShowWindow(h, SW_RESTORE);
    }
    force_front(h);
    sleep(Duration::from_millis(600));
    windows().into_iter().find(|w| w.pid == pid)
}

fn alt_tap() {
    let key = |up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_MENU, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, ..Default::default() } },
    };
    unsafe { SendInput(&[key(false), key(true)], std::mem::size_of::<INPUT>() as i32) };
}

/// Asks Windows to put a window in front. A background process may not take the foreground, so it borrows the
/// front app's input queue for the call, then (if that wasn't enough) taps Alt, which Windows counts as the user's.
pub fn force_front(h: HWND) {
    unsafe {
        if !IsWindow(Some(h)).as_bool() {
            return;
        }
        if IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        let fg = GetForegroundWindow();
        let (me, them) = (GetCurrentThreadId(), GetWindowThreadProcessId(fg, None));
        let attached = them != 0 && them != me && AttachThreadInput(me, them, true).as_bool();
        let ok = SetForegroundWindow(h).as_bool();
        let _ = BringWindowToTop(h);
        if attached {
            let _ = AttachThreadInput(me, them, false);
        }
        if !ok || GetForegroundWindow() != h {
            alt_tap();
            let _ = SetForegroundWindow(h);
        }
    }
}

/// Brings the window's app forward and waits until Windows reports it in front (up to ~1.2 s).
pub fn bring_to_front(w: &Win) -> bool {
    if front_pid() == Some(w.pid) {
        return true;
    }
    for _ in 0..3 {
        force_front(hwnd(w.id));
        for _ in 0..8 {
            sleep(Duration::from_millis(50));
            if front_pid() == Some(w.pid) {
                sleep(Duration::from_millis(100));
                return true;
            }
        }
    }
    front_pid() == Some(w.pid)
}

/// The topmost window (not Roamies) under a screen point.
pub fn window_at(x: f64, y: f64) -> Option<Win> {
    windows().into_iter().find(|w| w.r.contains(x, y))
}

/// The topmost window (not Roamies) under a physical pixel coordinate (mixed-DPI unambiguous!).
pub fn window_at_px(px: i32, py: i32) -> Option<Win> {
    windows()
        .into_iter()
        .find(|w| px >= w.px[0] && px < w.px[0] + w.px[2] && py >= w.px[1] && py < w.px[1] + w.px[3])
}

pub fn front_title() -> String {
    text_of(front_hwnd())
}

fn rect_arr(r: RECT) -> [i32; 4] {
    [r.left, r.top, r.right - r.left, r.bottom - r.top]
}

fn apply_rect_dwm(h: HWND, target_visible: [i32; 4], crossed_monitor: bool) {
    unsafe {
        if !IsWindow(Some(h)).as_bool() {
            return;
        }
        if IsIconic(h).as_bool() || IsZoomed(h).as_bool() {
            let _ = ShowWindow(h, SW_RESTORE);
            sleep(Duration::from_millis(40));
        }
        let w0 = rect_arr(window_rect_px(h));
        let f0 = rect_arr(frame_px(h));
        let c0 = crate::logic::compensate_dwm_border(target_visible, w0, f0);
        let _ = MoveWindow(h, c0[0], c0[1], c0[2], c0[3], true);
        if crossed_monitor {
            // Poll up to 3x40ms for Windows per-monitor DPI non-client border transition to settle cleanly.
            for _ in 0..3 {
                sleep(Duration::from_millis(40));
                if !IsWindow(Some(h)).as_bool() {
                    return;
                }
                let w1 = rect_arr(window_rect_px(h));
                let f1 = rect_arr(frame_px(h));
                let c1 = crate::logic::compensate_dwm_border(target_visible, w1, f1);
                let _ = MoveWindow(h, c1[0], c1[1], c1[2], c1[3], true);
                let f2 = rect_arr(frame_px(h));
                if (f2[0] - target_visible[0]).abs() <= 2
                    && (f2[1] - target_visible[1]).abs() <= 2
                    && (f2[2] - target_visible[2]).abs() <= 4
                    && (f2[3] - target_visible[3]).abs() <= 4
                {
                    break;
                }
            }
        }
    }
}

fn resolve_wm_window(args: &Value) -> Option<Win> {
    let spec = args["window"]
        .as_str()
        .or_else(|| args["target"].as_str())
        .or_else(|| args["app"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match spec {
        None | Some("front") => resolve("front"),
        Some(s) if s.starts_with("window:") || s.starts_with("app:") => resolve(s),
        Some(s) if s.chars().all(|c| c.is_ascii_digit() || c == '-') => resolve(&format!("window:{s}")),
        Some(s) => resolve(&format!("app:{s}")),
    }
}

/// Native Windows 11 mixed-DPI window manager & virtual desktop controller (0ms, zero PowerShell).
pub fn wm_apply(args: &Value) -> Value {
    let action = args["action"].as_str().unwrap_or("").trim().to_ascii_lowercase();
    match action.as_str() {
        "list" => {
            let front = front_pid();
            let list: Vec<Value> = windows()
                .iter()
                .take(30)
                .map(|w| {
                    let mut i = win_info(w);
                    if Some(w.pid) == front {
                        i["frontApp"] = true.into();
                    }
                    i
                })
                .collect();
            json!({ "ok": true, "windows": list })
        }
        "monitors" => {
            let list: Vec<Value> = monitors_sorted()
                .into_iter()
                .enumerate()
                .map(|(i, m)| {
                    json!({
                        "id": i + 1,
                        "leftPx": m.px.left,
                        "topPx": m.px.top,
                        "widthPx": m.px.right - m.px.left,
                        "heightPx": m.px.bottom - m.px.top,
                        "scale": m.scale,
                        "primary": m.primary,
                        "bounds": m.pt().ints(),
                        "boundsPx": m.px_arr(),
                        "workPx": m.work_arr(),
                    })
                })
                .collect();
            json!({ "ok": true, "monitors": list })
        }
        "virtual_desktop" | "workspace" => {
            let op = args["desktop_op"]
                .as_str()
                .or_else(|| args["workspace"].as_str())
                .or_else(|| args["direction"].as_str())
                .unwrap_or("next")
                .trim()
                .to_ascii_lowercase();
            let mods = crate::logic::MOD_WIN | crate::logic::MOD_CTRL;
            let (vk, label) = match op.as_str() {
                "next" | "right" => (0x27u16, "Switched to next virtual desktop."),
                "prev" | "previous" | "left" => (0x25u16, "Switched to previous virtual desktop."),
                "new" | "create" => (0x44u16, "Created a new virtual desktop."),
                "close" | "remove" => (0x73u16, "Closed the current virtual desktop."),
                _ => return json!({ "ok": false, "error": format!("Unknown virtual_desktop op: {op}") }),
            };
            crate::act::press_combo(mods, vk);
            json!({ "ok": true, "done": label })
        }
        "show_desktop" => {
            crate::act::press_combo(crate::logic::MOD_WIN, 0x44);
            json!({ "ok": true, "done": "Toggled desktop." })
        }
        "task_view" => {
            crate::act::press_combo(crate::logic::MOD_WIN, 0x09);
            json!({ "ok": true, "done": "Opened Task View." })
        }
        "clipboard_history" => {
            crate::act::press_combo(crate::logic::MOD_WIN, 0x56);
            json!({ "ok": true, "done": "Opened Clipboard History." })
        }
        "focus" | "bring_to_top" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            force_front(h);
            json!({ "ok": true, "done": format!("Focused {}.", w.app), "window": win_info(&w) })
        }
        "pin_top" | "always_on_top" | "unpin_top" | "toggle_pin" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            let currently_top = (unsafe { GetWindowLongW(h, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST.0) != 0;
            let want_top = match action.as_str() {
                "pin_top" | "always_on_top" => true,
                "unpin_top" => false,
                _ => !currently_top,
            };
            let insert_after = if want_top { HWND_TOPMOST } else { HWND_NOTOPMOST };
            let ok = unsafe { SetWindowPos(h, Some(insert_after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) }.is_ok();
            json!({
                "ok": ok,
                "pinned": want_top,
                "done": format!("{} {} always-on-top.", if want_top { "Pinned" } else { "Unpinned" }, w.app),
                "window": win_info(&w),
            })
        }
        "close" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            let _ = unsafe { PostMessageW(Some(h), WM_CLOSE, WPARAM(0), LPARAM(0)) };
            json!({ "ok": true, "done": format!("Closed {}.", w.app) })
        }
        "maximize" | "fullscreen" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            force_front(h);
            let _ = unsafe { ShowWindow(h, SW_MAXIMIZE) };
            json!({ "ok": true, "done": format!("Maximized {}.", w.app) })
        }
        "minimize" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            let _ = unsafe { ShowWindow(h, SW_MINIMIZE) };
            json!({ "ok": true, "done": format!("Minimized {}.", w.app) })
        }
        "restore" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            let _ = unsafe { ShowWindow(h, SW_RESTORE) };
            force_front(h);
            json!({ "ok": true, "done": format!("Restored {}.", w.app) })
        }
        "snap" | "center" | "move_to_monitor" | "move" | "resize" => {
            let Some(w) = resolve_wm_window(args) else {
                return json!({ "ok": false, "error": "No matching window is open." });
            };
            let h = hwnd(w.id);
            if !unsafe { IsWindow(Some(h)).as_bool() } {
                return json!({ "ok": false, "error": "That window closed." });
            }
            let cur_mon = monitor_at_px(w.px[0] + w.px[2] / 2, w.px[1] + w.px[3] / 2);
            let target_mon = if let Some(m_num) = args["monitor"]
                .as_u64()
                .map(|n| n as usize)
                .or_else(|| args["monitor"].as_str().and_then(|s| s.trim_start_matches("screen:").parse::<usize>().ok()))
            {
                let ms = monitors_sorted();
                if m_num >= 1 && m_num <= ms.len() {
                    ms[m_num - 1]
                } else {
                    return json!({ "ok": false, "error": format!("Monitor {m_num} not found (have {}).", ms.len()) });
                }
            } else {
                cur_mon
            };
            let crossed = cur_mon.px.left != target_mon.px.left || cur_mon.px.top != target_mon.px.top;
            let pos = args["position"]
                .as_str()
                .or_else(|| args["direction"].as_str())
                .unwrap_or(if action == "center" { "center" } else if action == "move_to_monitor" { "max" } else { "left" });
            let work = target_mon.work_arr();
            let rect = if action == "resize" && args["width"].is_number() && args["height"].is_number() {
                let rw = args["width"].as_i64().unwrap_or(work[2] as i64).clamp(240, work[2] as i64) as i32;
                let rh = args["height"].as_i64().unwrap_or(work[3] as i64).clamp(180, work[3] as i64) as i32;
                let rx = args["x"].as_i64().map(|v| v as i32).unwrap_or(work[0] + (work[2] - rw) / 2);
                let ry = args["y"].as_i64().map(|v| v as i32).unwrap_or(work[1] + (work[3] - rh) / 2);
                [rx, ry, rw, rh]
            } else {
                let Some(r) = crate::logic::compute_snap_px(work, pos) else {
                    return json!({ "ok": false, "error": format!("Unknown snap position: {pos}") });
                };
                r
            };
            apply_rect_dwm(h, rect, crossed);
            force_front(h);
            json!({
                "ok": true,
                "done": format!("Positioned {} ({pos}).", w.app),
                "boundsPx": rect,
                "crossedMonitor": crossed,
            })
        }
        other => json!({ "ok": false, "error": format!("Unsupported Windows wm action: {other}") }),
    }
}

// ---------- native Win32 fast helpers (zero PowerShell, zero new Cargo features) ----------

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: *mut c_void,
        lp_operation: *const u16,
        lp_file: *const u16,
        lp_parameters: *const u16,
        lp_directory: *const u16,
        n_show_cmd: i32,
    ) -> isize;
}

#[link(name = "user32")]
extern "system" {
    fn LockWorkStation() -> i32;
    fn OpenClipboard(hwnd_new_owner: *mut c_void) -> i32;
    fn CloseClipboard() -> i32;
    fn EmptyClipboard() -> i32;
    fn GetClipboardData(u_format: u32) -> *mut c_void;
    fn SetClipboardData(u_format: u32, h_mem: *mut c_void) -> *mut c_void;
}

#[link(name = "kernel32")]
extern "system" {
    fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> *mut c_void;
    fn GlobalLock(h_mem: *mut c_void) -> *mut c_void;
    fn GlobalUnlock(h_mem: *mut c_void) -> i32;
    fn GlobalFree(h_mem: *mut c_void) -> *mut c_void;
}

/// Launches a URL, app, or file natively via ShellExecuteW (~2ms, zero PowerShell).
pub fn shell_launch(target: &str, params: Option<&str>) -> Result<(), String> {
    let op = wide("open");
    let file = wide(target);
    let quoted_params = params.map(|p| {
        let trimmed = p.trim();
        if trimmed.contains(' ') && !(trimmed.starts_with('"') && trimmed.ends_with('"')) {
            format!("\"{}\"", trimmed.replace('"', "\\\""))
        } else {
            trimmed.to_string()
        }
    });
    let parms = quoted_params.as_deref().map(wide);
    let p_ptr = parms.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());
    let rc = unsafe { ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), file.as_ptr(), p_ptr, std::ptr::null(), 1) };
    if rc > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecuteW failed (code {rc}) for {target}"))
    }
}

/// Locks the Windows session natively via LockWorkStation() (~1ms).
pub fn lock_workstation() -> bool {
    unsafe { LockWorkStation() != 0 }
}

/// Reads plain UTF-16 text from the Windows clipboard (~1ms, zero PowerShell).
pub fn clipboard_get() -> Result<String, String> {
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("Clipboard is busy.".into());
        }
        let h = GetClipboardData(CF_UNICODETEXT);
        let res = if h.is_null() {
            Ok(String::new())
        } else {
            let ptr = GlobalLock(h) as *const u16;
            if ptr.is_null() {
                Ok(String::new())
            } else {
                let mut len = 0usize;
                while len < 65_536 && *ptr.add(len) != 0 {
                    len += 1;
                }
                let s = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
                let _ = GlobalUnlock(h);
                Ok(s)
            }
        };
        let _ = CloseClipboard();
        res
    }
}

/// Writes UTF-16 text to the Windows clipboard natively (~1ms, zero PowerShell).
pub fn clipboard_set(text: &str) -> Result<(), String> {
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;
    let units = wide(text);
    let bytes = units.len() * std::mem::size_of::<u16>();
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("Clipboard is busy.".into());
        }
        let _ = EmptyClipboard();
        let h = GlobalAlloc(GMEM_MOVEABLE, bytes);
        if h.is_null() {
            let _ = CloseClipboard();
            return Err("Clipboard allocation failed.".into());
        }
        let dst = GlobalLock(h) as *mut u16;
        if dst.is_null() {
            let _ = GlobalFree(h);
            let _ = CloseClipboard();
            return Err("Clipboard lock failed.".into());
        }
        std::ptr::copy_nonoverlapping(units.as_ptr(), dst, units.len());
        let _ = GlobalUnlock(h);
        if SetClipboardData(CF_UNICODETEXT, h).is_null() {
            let _ = GlobalFree(h);
            let _ = CloseClipboard();
            return Err("SetClipboardData failed.".into());
        }
        let _ = CloseClipboard();
        Ok(())
    }
}
