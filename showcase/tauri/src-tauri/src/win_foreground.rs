// Windows Tier-0 foreground window watcher using SetWinEventHook (EVENT_SYSTEM_FOREGROUND +
// EVENT_OBJECT_NAMECHANGE). Zero polling, 0.0% idle CPU, 0ms latency push to the Node sidecar so
// JARVIS always knows the active app, window title, and monitor immediately.
#![cfg(target_os = "windows")]

use serde_json::json;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use tauri::AppHandle;

const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
const EVENT_OBJECT_NAMECHANGE: u32 = 0x800C;
const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;
const OBJID_WINDOW: i32 = 0;
const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
const MONITOR_DEFAULTTONEAREST: u32 = 2;

#[repr(C)]
#[derive(Default)]
struct Msg {
    hwnd: isize,
    message: u32,
    wparam: usize,
    lparam: isize,
    time: u32,
    pt_x: i32,
    pt_y: i32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
struct MonitorInfo {
    cb_size: u32,
    rc_monitor: Rect,
    rc_work: Rect,
    dw_flags: u32,
}

type WinEventProc = unsafe extern "system" fn(
    h_win_event_hook: isize,
    event: u32,
    hwnd: isize,
    id_object: i32,
    id_child: i32,
    dw_event_thread: u32,
    dwms_event_time: u32,
);

#[link(name = "user32")]
extern "system" {
    fn SetWinEventHook(
        event_min: u32,
        event_max: u32,
        hmod_win_event_proc: isize,
        pfn_win_event_proc: WinEventProc,
        id_process: u32,
        id_thread: u32,
        dw_flags: u32,
    ) -> isize;
    fn UnhookWinEvent(h_win_event_hook: isize) -> i32;
    fn GetMessageW(lp_msg: *mut Msg, hwnd: isize, w_msg_filter_min: u32, w_msg_filter_max: u32) -> i32;
    fn GetForegroundWindow() -> isize;
    fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
    fn GetMonitorInfoW(hmonitor: isize, lpmi: *mut MonitorInfo) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
    fn QueryFullProcessImageNameW(h_process: isize, dw_flags: u32, lp_exe_name: *mut u16, lpdw_size: *mut u32) -> i32;
    fn CloseHandle(h_object: isize) -> i32;
}

static APP: OnceLock<AppHandle> = OnceLock::new();
static LAST_SIG: OnceLock<Mutex<String>> = OnceLock::new();
static LAST_HWND: AtomicIsize = AtomicIsize::new(0);

fn window_title(hwnd: isize) -> String {
    let mut buf = [0u16; 512];
    let n = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    if n <= 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..n as usize]).trim().to_string()
}

fn process_exe(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h == 0 {
        return String::new();
    }
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) };
    unsafe { CloseHandle(h) };
    if ok == 0 || len == 0 {
        return String::new();
    }
    let full = String::from_utf16_lossy(&buf[..len as usize]);
    let file = full.rsplit(['\\', '/']).next().unwrap_or("");
    file.strip_suffix(".exe").or_else(|| file.strip_suffix(".EXE")).unwrap_or(file).to_string()
}

fn monitor_bounds(hwnd: isize) -> Option<[i32; 4]> {
    let hmon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    if hmon == 0 {
        return None;
    }
    let mut mi = MonitorInfo {
        cb_size: std::mem::size_of::<MonitorInfo>() as u32,
        rc_monitor: Rect::default(),
        rc_work: Rect::default(),
        dw_flags: 0,
    };
    if unsafe { GetMonitorInfoW(hmon, &mut mi) } == 0 {
        return None;
    }
    let r = mi.rc_monitor;
    Some([r.left, r.top, r.right - r.left, r.bottom - r.top])
}

fn emit_foreground(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid == 0 || pid == std::process::id() {
        return;
    }
    let exe = process_exe(pid);
    let low = exe.to_lowercase();
    if low.is_empty() || matches!(low.as_str(), "roamies" | "roamies-voice" | "roamies-hands" | "pradip-jarvis" | "jarvis") {
        return;
    }
    let title = window_title(hwnd);
    let mon_px = monitor_bounds(hwnd);
    let sig = format!("{pid}|{exe}|{title}|{mon_px:?}");
    let cache = LAST_SIG.get_or_init(|| Mutex::new(String::new()));
    if let Ok(mut guard) = cache.lock() {
        if *guard == sig {
            return;
        }
        *guard = sig;
    }
    LAST_HWND.store(hwnd, Ordering::Relaxed);
    if let Some(app) = APP.get() {
        let mut msg = json!({
            "type": "front_changed",
            "app": exe,
            "exe": exe,
            "title": title,
            "hwnd": hwnd,
        });
        if let Some(px) = mon_px {
            msg["monitorPx"] = json!(px);
        }
        crate::to_sidecar(app, &msg);
    }
}

unsafe extern "system" fn win_event_cb(
    _hook: isize,
    event: u32,
    hwnd: isize,
    id_object: i32,
    _id_child: i32,
    _thread: u32,
    _time: u32,
) {
    if hwnd == 0 || id_object != OBJID_WINDOW {
        return;
    }
    if event == EVENT_SYSTEM_FOREGROUND {
        emit_foreground(hwnd);
    } else if event == EVENT_OBJECT_NAMECHANGE {
        let fg = GetForegroundWindow();
        if fg == hwnd && fg != 0 {
            emit_foreground(fg);
        }
    }
}

static HOOK_TID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentThreadId() -> u32;
}

#[link(name = "user32")]
extern "system" {
    fn PostThreadMessageW(id_thread: u32, msg: u32, wparam: usize, lparam: isize) -> i32;
}

pub(crate) fn stop() {
    const WM_QUIT: u32 = 0x0012;
    let tid = HOOK_TID.swap(0, Ordering::SeqCst);
    if tid != 0 {
        unsafe {
            PostThreadMessageW(tid, WM_QUIT, 0, 0);
        }
    }
}

pub(crate) fn watch(app: AppHandle) {
    let _ = APP.set(app);
    thread::spawn(|| unsafe {
        HOOK_TID.store(GetCurrentThreadId(), Ordering::SeqCst);
        let h_fg = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            0,
            win_event_cb,
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        let h_title = SetWinEventHook(
            EVENT_OBJECT_NAMECHANGE,
            EVENT_OBJECT_NAMECHANGE,
            0,
            win_event_cb,
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        // Emit initial foreground window once at startup
        emit_foreground(GetForegroundWindow());
        let mut msg = Msg::default();
        while GetMessageW(&mut msg, 0, 0, 0) > 0 {
            if crate::sidecar::QUITTING.load(Ordering::SeqCst) {
                break;
            }
        }
        HOOK_TID.store(0, Ordering::SeqCst);
        if h_fg != 0 {
            UnhookWinEvent(h_fg);
        }
        if h_title != 0 {
            UnhookWinEvent(h_title);
        }
    });
}
