//! Location for browser tabs (macOS).
//!
//! WKWebView on macOS has no location source of its own (Safari brings its own): after the
//! permission question (`browser_page.rs`, the proxy's geolocation call) WebKit asked nobody and
//! the page timed out (code 3; locationd never saw Forgor). So Forgor gives each process pool a
//! provider through WebKit's C API (`WKGeolocationManagerSetProvider`; on Cocoa a WKContextRef is
//! the WKProcessPool object itself) that runs CoreLocation while a page wants positions.
//! The site's permission is still asked first by WebKit through the proxy; macOS asks once for
//! Forgor itself (Info.plist's NSLocation… usage texts).

pub use mac::attach;

mod mac {
    use objc2::encode::{Encode, Encoding};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{class, define_class, msg_send, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{NSArray, NSError};
    use std::cell::RefCell;
    use std::collections::BTreeSet;
    use std::ffi::c_void;

    type ManagerRef = *const c_void;

    #[repr(C)]
    struct ProviderV1 {
        version: i32,
        client_info: *const c_void,
        start_updating: extern "C" fn(ManagerRef, *const c_void),
        stop_updating: extern "C" fn(ManagerRef, *const c_void),
        set_enable_high_accuracy: extern "C" fn(ManagerRef, bool, *const c_void),
    }

    // SAFETY: only fixed function pointers and a null client pointer, never written.
    unsafe impl Sync for ProviderV1 {}

    #[link(name = "WebKit", kind = "framework")]
    unsafe extern "C" {
        fn WKContextGetGeolocationManager(context: *const c_void) -> ManagerRef;
        fn WKGeolocationManagerSetProvider(manager: ManagerRef, provider: *const ProviderV1);
        fn WKGeolocationPositionCreate(timestamp: f64, latitude: f64, longitude: f64, accuracy: f64) -> *const c_void;
        fn WKGeolocationManagerProviderDidChangePosition(manager: ManagerRef, position: *const c_void);
        fn WKGeolocationManagerProviderDidFailToDeterminePosition(manager: ManagerRef);
        fn WKRelease(object: *const c_void);
    }

    #[link(name = "CoreLocation", kind = "framework")]
    unsafe extern "C" {}

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Coordinate {
        latitude: f64,
        longitude: f64,
    }
    // SAFETY: CLLocationCoordinate2D is two doubles.
    unsafe impl Encode for Coordinate {
        const ENCODING: Encoding = Encoding::Struct("CLLocationCoordinate2D", &[f64::ENCODING, f64::ENCODING]);
    }

    /// A position, kept to answer the next page at once while it's fresh.
    #[derive(Clone, Copy)]
    struct Position {
        at: f64,
        latitude: f64,
        longitude: f64,
        accuracy: f64,
    }

    /// How old a kept position may be to answer a new page with right away.
    const FRESH_SECS: f64 = 60.0;

    #[derive(Default)]
    struct State {
        /// Pools that have the provider.
        pools: BTreeSet<usize>,
        /// WebKit's managers that want positions now.
        wanting: Vec<usize>,
        location: Option<Retained<AnyObject>>,
        delegate: Option<Retained<Delegate>>,
        last: Option<Position>,
    }

    thread_local! {
        static STATE: RefCell<State> = RefCell::new(State::default());
    }

    static PROVIDER: ProviderV1 = ProviderV1 {
        version: 1,
        client_info: std::ptr::null(),
        start_updating: start,
        stop_updating: stop,
        set_enable_high_accuracy: high_accuracy,
    };

    // CLAuthorizationStatus
    const NOT_DETERMINED: i32 = 0;
    const RESTRICTED: i32 = 1;
    const DENIED: i32 = 2;
    // CLError
    const ERROR_DENIED: isize = 1;

    fn now() -> f64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
    }

    fn send(manager: usize, p: Position) {
        // SAFETY: WebKit's C API on its main thread; the position is released after handing it over.
        unsafe {
            let pos = WKGeolocationPositionCreate(p.at, p.latitude, p.longitude, p.accuracy);
            if pos.is_null() {
                return;
            }
            WKGeolocationManagerProviderDidChangePosition(manager as ManagerRef, pos);
            WKRelease(pos);
        }
    }

    fn fail_all() {
        let wanting = STATE.with(|s| std::mem::take(&mut s.borrow_mut().wanting));
        for m in wanting {
            // SAFETY: a manager WebKit handed us in start_updating.
            unsafe { WKGeolocationManagerProviderDidFailToDeterminePosition(m as ManagerRef) };
        }
        stop_location();
    }

    fn status(location: &AnyObject) -> i32 {
        // SAFETY: CLLocationManager's authorizationStatus (macOS 11+).
        unsafe { msg_send![location, authorizationStatus] }
    }

    fn location_manager(mtm: MainThreadMarker) -> Retained<AnyObject> {
        if let Some(l) = STATE.with(|s| s.borrow().location.clone()) {
            return l;
        }
        let delegate = Delegate::new(mtm);
        // SAFETY: CLLocationManager made and used on the main thread; its delegate is kept in STATE.
        let location: Retained<AnyObject> = unsafe {
            let l: Retained<AnyObject> = msg_send![class!(CLLocationManager), new];
            let () = msg_send![&*l, setDelegate: &*delegate];
            l
        };
        STATE.with(|s| {
            let mut s = s.borrow_mut();
            s.location = Some(location.clone());
            s.delegate = Some(delegate);
        });
        location
    }

    fn stop_location() {
        if let Some(l) = STATE.with(|s| s.borrow().location.clone()) {
            // SAFETY: CLLocationManager's public stop.
            unsafe {
                let () = msg_send![&*l, stopUpdatingLocation];
            }
        }
    }

    extern "C" fn start(manager: ManagerRef, _info: *const c_void) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let m = manager as usize;
        let fresh = STATE.with(|s| {
            let mut s = s.borrow_mut();
            if !s.wanting.contains(&m) {
                s.wanting.push(m);
            }
            s.last.filter(|p| now() - p.at < FRESH_SECS)
        });
        if let Some(p) = fresh {
            send(m, p);
        }
        let location = location_manager(mtm);
        match status(&location) {
            RESTRICTED | DENIED => fail_all(),
            st => {
                // SAFETY: CLLocationManager's public calls on the main thread. Asking for
                // permission first shows macOS's question once; starting asks again after.
                unsafe {
                    if st == NOT_DETERMINED {
                        let () = msg_send![&*location, requestWhenInUseAuthorization];
                    }
                    let () = msg_send![&*location, startUpdatingLocation];
                }
            }
        }
    }

    extern "C" fn stop(manager: ManagerRef, _info: *const c_void) {
        let empty = STATE.with(|s| {
            let mut s = s.borrow_mut();
            s.wanting.retain(|m| *m != manager as usize);
            s.wanting.is_empty()
        });
        if empty {
            stop_location();
        }
    }

    extern "C" fn high_accuracy(_manager: ManagerRef, on: bool, _info: *const c_void) {
        if let Some(l) = STATE.with(|s| s.borrow().location.clone()) {
            // kCLLocationAccuracyBest = -1, kCLLocationAccuracyHundredMeters = 100.
            let accuracy: f64 = if on { -1.0 } else { 100.0 };
            // SAFETY: CLLocationManager's public desiredAccuracy.
            unsafe {
                let () = msg_send![&*l, setDesiredAccuracy: accuracy];
            }
        }
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorLocationDelegate"]
        struct Delegate;

        impl Delegate {
            #[unsafe(method(locationManager:didUpdateLocations:))]
            fn updated(&self, _manager: &AnyObject, locations: &NSArray<AnyObject>) {
                let Some(last) = locations.lastObject() else { return };
                // SAFETY: CLLocation's public properties.
                let p = unsafe {
                    let c: Coordinate = msg_send![&*last, coordinate];
                    let accuracy: f64 = msg_send![&*last, horizontalAccuracy];
                    let date: Retained<AnyObject> = msg_send![&*last, timestamp];
                    let at: f64 = msg_send![&*date, timeIntervalSince1970];
                    Position { at, latitude: c.latitude, longitude: c.longitude, accuracy: accuracy.max(0.0) }
                };
                if !(p.latitude.is_finite() && p.longitude.is_finite()) {
                    return;
                }
                let wanting = STATE.with(|s| {
                    let mut s = s.borrow_mut();
                    s.last = Some(p);
                    s.wanting.clone()
                });
                for m in wanting {
                    send(m, p);
                }
            }

            #[unsafe(method(locationManager:didFailWithError:))]
            fn failed(&self, _manager: &AnyObject, error: &NSError) {
                // kCLErrorLocationUnknown (0) means "still trying"; denied ends it.
                if error.code() == ERROR_DENIED {
                    fail_all();
                }
            }

            #[unsafe(method(locationManagerDidChangeAuthorization:))]
            fn authorization(&self, manager: &AnyObject) {
                let wanting = STATE.with(|s| !s.borrow().wanting.is_empty());
                if !wanting {
                    return;
                }
                match status(manager) {
                    RESTRICTED | DENIED => fail_all(),
                    NOT_DETERMINED => {}
                    // SAFETY: CLLocationManager's public start.
                    _ => unsafe {
                        let () = msg_send![manager, startUpdatingLocation];
                    },
                }
            }
        }
    );

    impl Delegate {
        fn new(mtm: MainThreadMarker) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(());
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    /// Gives the webview's process pool Forgor's location source (once per pool; main thread).
    pub fn attach(web: &AnyObject) {
        if MainThreadMarker::new().is_none() {
            return;
        }
        // SAFETY: WKWebView's public configuration and processPool. On Cocoa WebKit's C API
        // objects are their Objective-C wrappers, so the pool is the WKContextRef.
        unsafe {
            let config: Option<Retained<AnyObject>> = msg_send![web, configuration];
            let Some(config) = config else { return };
            let pool: Option<Retained<AnyObject>> = msg_send![&*config, processPool];
            let Some(pool) = pool else { return };
            let key = Retained::as_ptr(&pool) as usize;
            if !STATE.with(|s| s.borrow_mut().pools.insert(key)) {
                return;
            }
            let manager = WKContextGetGeolocationManager(Retained::as_ptr(&pool) as *const c_void);
            if manager.is_null() {
                return;
            }
            WKGeolocationManagerSetProvider(manager, &PROVIDER);
            // The pool must outlive the provider's use: process pools live as long as the app,
            // but keep it anyway so the key can't be reused by another object.
            std::mem::forget(pool);
        }
    }
}
