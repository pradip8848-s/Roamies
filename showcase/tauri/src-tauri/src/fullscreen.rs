// Fullscreen game detection on macOS and Windows.
// macOS: GLFW/SDL fullscreen windows above layer 0 hide the cursor and pin it.
// Windows: SHQueryUserNotificationState (QUNS_RUNNING_D3D_FULL_SCREEN / QUNS_BUSY) + foreground rect covering
// its monitor completely -> pause click interception on the game's monitor so clicks/FPS are never disturbed!

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::{thread, time::Duration};

    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use tauri::{AppHandle, Manager};

    use crate::snapshot::ns_string;

    pub(crate) static GAME: AtomicBool = AtomicBool::new(false);

    #[repr(C)]
    #[derive(Clone, Copy, Debug, Default, PartialEq)]
    pub(crate) struct Rect {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> *const c_void;
        fn CGRectMakeWithDictionaryRepresentation(dict: *const c_void, rect: *mut Rect) -> bool;
        fn CGGetActiveDisplayList(max: u32, displays: *mut u32, count: *mut u32) -> i32;
        fn CGDisplayBounds(display: u32) -> Rect;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const c_void);
    }

    const ON_SCREEN_ONLY: u32 = 1 << 0;
    const EXCLUDE_DESKTOP: u32 = 1 << 4;

    pub(crate) fn watch(app: AppHandle) {
        thread::spawn(move || {
            let mut n: u32 = 0;
            loop {
                thread::sleep(Duration::from_millis(500));
                if crate::sidecar::QUITTING.load(Ordering::SeqCst) {
                    return;
                }
                n = n.wrapping_add(1);
                let on = game_in_front();
                let was = GAME.swap(on, Ordering::Relaxed);
                if on != was {
                    eprintln!("[fullscreen] game {}", if on { "in front" } else { "gone" });
                }
                if on != was || (on && n.is_multiple_of(4)) {
                    if on {
                        crate::OVERLAY_HOT.store(false, Ordering::Relaxed);
                    }
                    for (label, w) in app.webview_windows() {
                        if crate::is_overlay(&label) {
                            if on {
                                let _ = w.set_ignore_cursor_events(true);
                            }
                            let _ = w.eval(format!("window.__roamieGame&&__roamieGame({on})"));
                        }
                    }
                }
            }
        });
    }

    fn game_in_front() -> bool {
        autoreleasepool(|_| unsafe {
            let ws: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
            let front: *mut AnyObject = msg_send![ws, frontmostApplication];
            if front.is_null() {
                return false;
            }
            let pid: i32 = msg_send![front, processIdentifier];
            if pid == std::process::id() as i32 {
                return false;
            }
            let displays = displays();
            let list = CGWindowListCopyWindowInfo(ON_SCREEN_ONLY | EXCLUDE_DESKTOP, 0);
            if list.is_null() {
                return false;
            }
            let windows = list as *mut AnyObject;
            let (k_pid, k_layer, k_bounds) = (ns_string(c"kCGWindowOwnerPID"), ns_string(c"kCGWindowLayer"), ns_string(c"kCGWindowBounds"));
            let count: usize = msg_send![windows, count];
            let mut found = false;
            for i in 0..count {
                let w: *mut AnyObject = msg_send![windows, objectAtIndex: i];
                let owner: *mut AnyObject = msg_send![w, objectForKey: k_pid];
                let layer: *mut AnyObject = msg_send![w, objectForKey: k_layer];
                let bounds: *mut AnyObject = msg_send![w, objectForKey: k_bounds];
                if owner.is_null() || layer.is_null() || bounds.is_null() {
                    continue;
                }
                let owner_pid: i32 = msg_send![owner, intValue];
                if owner_pid != pid {
                    continue;
                }
                let level: i32 = msg_send![layer, intValue];
                let mut r = Rect::default();
                if CGRectMakeWithDictionaryRepresentation(bounds as *const c_void, &mut r) && is_game_window(level, r, &displays) {
                    found = true;
                    break;
                }
            }
            CFRelease(list);
            found
        })
    }

    fn displays() -> Vec<Rect> {
        let mut ids = [0u32; 16];
        let mut n = 0u32;
        if unsafe { CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut n) } != 0 {
            return Vec::new();
        }
        ids[..n as usize].iter().map(|&d| unsafe { CGDisplayBounds(d) }).collect()
    }

    fn is_game_window(layer: i32, r: Rect, displays: &[Rect]) -> bool {
        let near = |a: f64, b: f64| (a - b).abs() < 1.0;
        layer > 0 && displays.iter().any(|d| near(r.x, d.x) && near(r.y, d.y) && near(r.w, d.w) && near(r.h, d.h))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const MAIN: Rect = Rect { x: 0.0, y: 0.0, w: 1512.0, h: 982.0 };
        const SIDE: Rect = Rect { x: 1512.0, y: -200.0, w: 1920.0, h: 1080.0 };

        #[test]
        fn a_screen_sized_window_above_the_menu_bar_is_a_game() {
            assert!(is_game_window(25, MAIN, &[MAIN, SIDE]));
            assert!(is_game_window(25, SIDE, &[MAIN, SIDE]));
        }

        #[test]
        fn ordinary_and_partial_windows_are_not() {
            assert!(!is_game_window(0, MAIN, &[MAIN, SIDE]));
            assert!(!is_game_window(3, Rect { w: 800.0, ..MAIN }, &[MAIN, SIDE]));
            assert!(!is_game_window(25, Rect { x: 1512.0, ..MAIN }, &[MAIN, SIDE]));
            assert!(!is_game_window(25, MAIN, &[]));
        }
    }
}

#[cfg(target_os = "windows")]
mod win {
    use std::collections::HashSet;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::{thread, time::Duration};
    use tauri::{AppHandle, Manager};

    pub(crate) static GAME: AtomicBool = AtomicBool::new(false);
    static GAME_OVERLAYS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

    pub(crate) fn is_game_on(label: &str) -> bool {
        if !GAME.load(Ordering::Relaxed) {
            return false;
        }
        GAME_OVERLAYS
            .get()
            .and_then(|m| m.lock().ok())
            .map_or(false, |s| s.contains(label))
    }

    const QUNS_BUSY: i32 = 2;
    const QUNS_RUNNING_D3D_FULL_SCREEN: i32 = 3;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;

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

    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryUserNotificationState(pquns: *mut i32) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowRect(hwnd: isize, lp_rect: *mut Rect) -> i32;
        fn GetWindowLongW(hwnd: isize, index: i32) -> i32;
        fn GetClassNameW(hwnd: isize, lp_class_name: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
        fn GetMonitorInfoW(hmonitor: isize, lpmi: *mut MonitorInfo) -> i32;
    }

    const GWL_STYLE: i32 = -16;
    const WS_CAPTION: i32 = 0x00C0_0000;
    const WS_THICKFRAME: i32 = 0x0004_0000;
    const QUNS_PRESENTATION_MODE: i32 = 4;

    /// Returns the physical-pixel monitor rect of a fullscreen game, presentation, or borderless fullscreen video
    /// app if one is in front (ignoring desktop shell Progman/WorkerW), else None.
    fn fullscreen_monitor_px() -> Option<Rect> {
        unsafe {
            let fg = GetForegroundWindow();
            if fg == 0 {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, &mut pid);
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            let mut cls = [0u16; 64];
            let clen = GetClassNameW(fg, cls.as_mut_ptr(), cls.len() as i32);
            if clen > 0 {
                let name = String::from_utf16_lossy(&cls[..clen as usize]);
                if matches!(name.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
                    return None;
                }
            }
            let mut wr = Rect::default();
            if GetWindowRect(fg, &mut wr) == 0 {
                return None;
            }
            let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            if hmon == 0 {
                return None;
            }
            let mut mi = MonitorInfo {
                cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                rc_monitor: Rect::default(),
                rc_work: Rect::default(),
                dw_flags: 0,
            };
            if GetMonitorInfoW(hmon, &mut mi) == 0 {
                return None;
            }
            let m = mi.rc_monitor;
            let covers = wr.left <= m.left + 2 && wr.top <= m.top + 2 && wr.right >= m.right - 2 && wr.bottom >= m.bottom - 2;
            if !covers {
                return None;
            }
            let mut state: i32 = 0;
            let hr = SHQueryUserNotificationState(&mut state);
            let quns_fs = hr == 0 && matches!(state, QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_BUSY | QUNS_PRESENTATION_MODE);
            let style = GetWindowLongW(fg, GWL_STYLE);
            let borderless_fs = (style & WS_CAPTION) == 0 && (style & WS_THICKFRAME) == 0;
            (quns_fs || borderless_fs).then_some(m)
        }
    }

    pub(crate) fn watch(app: AppHandle) {
        thread::spawn(move || {
            let mut last_rect: Option<(i32, i32, i32, i32)> = None;
            loop {
                thread::sleep(Duration::from_millis(750));
                if crate::sidecar::QUITTING.load(Ordering::SeqCst) {
                    return;
                }
                let fs_mon = fullscreen_monitor_px().map(|r| (r.left, r.top, r.right - r.left, r.bottom - r.top));
                let on = fs_mon.is_some();
                GAME.store(on, Ordering::Relaxed);
                if fs_mon != last_rect {
                    last_rect = fs_mon;
                    eprintln!("[fullscreen] windows fullscreen {}", if on { "active" } else { "cleared" });
                    let mut active_set = HashSet::new();
                    for (label, w) in app.webview_windows() {
                        if !crate::is_overlay(&label) {
                            continue;
                        }
                        let on_this_mon = match (fs_mon, w.outer_position()) {
                            (Some((mx, my, _, _)), Ok(pos)) => (pos.x - mx).abs() <= 8 && (pos.y - my).abs() <= 8,
                            _ => false,
                        };
                        if on_this_mon {
                            active_set.insert(label.clone());
                            let _ = w.set_ignore_cursor_events(true);
                            if let Some(hot_set) = crate::HOT_OVERLAYS.get() {
                                if let Ok(mut g) = hot_set.lock() {
                                    g.remove(&label);
                                    crate::OVERLAY_HOT.store(!g.is_empty(), Ordering::Relaxed);
                                }
                            }
                        } else {
                            // Fullscreen cleared on this monitor: re-promote overlay cleanly above other windows.
                            let _ = crate::keep_on_top(&w, true);
                        }
                        let _ = w.eval(format!("window.__roamieGame&&__roamieGame({on_this_mon})"));
                    }
                    let store = GAME_OVERLAYS.get_or_init(|| Mutex::new(HashSet::new()));
                    if let Ok(mut g) = store.lock() {
                        *g = active_set;
                    }
                }
            }
        });
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn is_game_on(_label: &str) -> bool {
    mac::GAME.load(std::sync::atomic::Ordering::Relaxed)
}

#[cfg(target_os = "macos")]
pub(crate) use mac::{watch, GAME};
#[cfg(target_os = "windows")]
pub(crate) use win::{is_game_on, watch};
