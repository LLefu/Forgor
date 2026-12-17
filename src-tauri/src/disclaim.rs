//! Starting another app's programs (T3 Code's server and command line) so that
//! macOS doesn't hold Forgor responsible for them.
//!
//! macOS attributes privacy checks (files, App Management…) to the
//! "responsible" app: by default whoever started a process. T3's server, its
//! helpers and the coding agents it runs all counted as Forgor, so T3 touching
//! its own app bundle showed "Forgor was prevented from modifying apps", and
//! agents' file access asked for Forgor. Started with the responsibility
//! disclaimed (`responsibility_spawnattrs_setdisclaim`, what Chromium and
//! Xcode's tools use), they count as T3 Code itself.
//!
//! Elsewhere this is plain `std::process`.

use std::process::{Command, Output};

#[cfg(not(target_os = "macos"))]
pub use std::process::Child as Process;

/// Runs it to the end and collects its output, like `Command::output`.
#[cfg(not(target_os = "macos"))]
pub fn output(cmd: &mut Command) -> std::io::Result<Output> {
    cmd.output()
}

/// Starts it (stdin from /dev/null, stdout/stderr as given or /dev/null).
#[cfg(not(target_os = "macos"))]
pub fn spawn(cmd: &mut Command, out: Option<std::fs::File>, err: Option<std::fs::File>) -> std::io::Result<Process> {
    use std::process::Stdio;
    cmd.stdin(Stdio::null());
    cmd.stdout(out.map(Stdio::from).unwrap_or_else(Stdio::null));
    cmd.stderr(err.map(Stdio::from).unwrap_or_else(Stdio::null));
    cmd.spawn()
}

/// Starts it and hands back its stdout to read as it comes (stderr to the given file or /dev/null).
#[cfg(not(target_os = "macos"))]
pub fn spawn_reading(cmd: &mut Command, err: Option<std::fs::File>) -> std::io::Result<(Process, Box<dyn std::io::Read + Send>)> {
    use std::process::Stdio;
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(err.map(Stdio::from).unwrap_or_else(Stdio::null));
    let mut child = cmd.spawn()?;
    let out = child.stdout.take().ok_or_else(|| std::io::Error::other("no stdout"))?;
    Ok((child, Box::new(out)))
}

#[cfg(target_os = "macos")]
pub use mac::{output, spawn, spawn_reading, Process};

/// Starts it with stdout and stderr piped to us (stdin from /dev/null).
#[cfg(not(target_os = "macos"))]
fn spawn_piped(cmd: &mut Command) -> std::io::Result<(Process, Box<dyn std::io::Read + Send>, Box<dyn std::io::Read + Send>)> {
    use std::process::Stdio;
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn()?;
    let out = child.stdout.take().ok_or_else(|| std::io::Error::other("no stdout"))?;
    let err = child.stderr.take().ok_or_else(|| std::io::Error::other("no stderr"))?;
    Ok((child, Box::new(out), Box::new(err)))
}

#[cfg(target_os = "macos")]
use mac::spawn_piped;

/// `output`, but it gives up after `limit`: the program is killed and the error is `TimedOut`
/// (`t3 pair` once never came back, and T3's page waited for it).
pub fn output_within(cmd: &mut Command, limit: std::time::Duration) -> std::io::Result<Output> {
    let (mut process, out, err) = spawn_piped(cmd)?;
    let read = |mut from: Box<dyn std::io::Read + Send>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = from.read_to_end(&mut buf);
            buf
        })
    };
    let (stdout, stderr) = (read(out), read(err));
    let deadline = std::time::Instant::now() + limit;
    loop {
        if let Some(status) = process.try_wait()? {
            return Ok(Output { status, stdout: stdout.join().unwrap_or_default(), stderr: stderr.join().unwrap_or_default() });
        }
        if std::time::Instant::now() >= deadline {
            let _ = process.kill();
            let _ = process.wait();
            return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "it didn't finish in time"));
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::process::ExitStatus;
    use std::ffi::{CString, OsStr};
    use std::fs::File;
    use std::io::{Error, Read, Result};
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::process::ExitStatusExt;

    extern "C" {
        // libSystem (macOS 10.14+); not in the libc crate.
        fn responsibility_spawnattrs_setdisclaim(attrs: *mut libc::posix_spawnattr_t, disclaim: libc::c_int) -> libc::c_int;
        // macOS 10.15+.
        fn posix_spawn_file_actions_addchdir_np(actions: *mut libc::posix_spawn_file_actions_t, path: *const libc::c_char) -> libc::c_int;
    }

    /// Only the descriptors set up below reach the child (Apple's extension).
    const POSIX_SPAWN_CLOEXEC_DEFAULT: libc::c_short = 0x4000;

    fn check(code: libc::c_int) -> Result<()> {
        if code == 0 { Ok(()) } else { Err(Error::from_raw_os_error(code)) }
    }

    fn cstr(s: &OsStr) -> Result<CString> {
        CString::new(s.as_bytes()).map_err(|_| Error::other("a NUL byte in a command"))
    }

    /// A process started by `spawn`: the parts of `std::process::Child` Forgor uses.
    pub struct Process {
        pid: libc::pid_t,
        status: Option<ExitStatus>,
    }

    impl Process {
        pub fn id(&self) -> u32 {
            self.pid as u32
        }

        fn reap(&mut self, flags: libc::c_int) -> Result<Option<ExitStatus>> {
            if let Some(s) = self.status {
                return Ok(Some(s));
            }
            let mut raw = 0;
            loop {
                let r = unsafe { libc::waitpid(self.pid, &mut raw, flags) };
                if r == -1 && Error::last_os_error().raw_os_error() == Some(libc::EINTR) {
                    continue;
                }
                if r == -1 {
                    return Err(Error::last_os_error());
                }
                if r == 0 {
                    return Ok(None); // still running (WNOHANG)
                }
                let s = ExitStatus::from_raw(raw);
                self.status = Some(s);
                return Ok(Some(s));
            }
        }

        pub fn try_wait(&mut self) -> Result<Option<ExitStatus>> {
            self.reap(libc::WNOHANG)
        }

        pub fn wait(&mut self) -> Result<ExitStatus> {
            self.reap(0).map(|s| s.expect("waitpid without WNOHANG returns a status"))
        }

        pub fn kill(&mut self) -> Result<()> {
            if self.status.is_some() {
                return Ok(());
            }
            if unsafe { libc::kill(self.pid, libc::SIGKILL) } == 0 { Ok(()) } else { Err(Error::last_os_error()) }
        }
    }

    /// The child's environment: Forgor's, with the command's own changes.
    fn environment(cmd: &Command) -> Result<Vec<CString>> {
        let mut vars: Vec<(std::ffi::OsString, std::ffi::OsString)> = std::env::vars_os().collect();
        for (key, value) in cmd.get_envs() {
            vars.retain(|(k, _)| k != key);
            if let Some(v) = value {
                vars.push((key.to_owned(), v.to_owned()));
            }
        }
        vars.iter()
            .map(|(k, v)| {
                let mut b = k.as_bytes().to_vec();
                b.push(b'=');
                b.extend_from_slice(v.as_bytes());
                CString::new(b).map_err(|_| Error::other("a NUL byte in the environment"))
            })
            .collect()
    }

    /// Starts `cmd` with responsibility disclaimed. stdin is /dev/null;
    /// stdout/stderr go to the given files, else /dev/null.
    pub fn spawn(cmd: &mut Command, out: Option<File>, err: Option<File>) -> Result<Process> {
        let program = cstr(cmd.get_program())?;
        let mut args = vec![program.clone()];
        for a in cmd.get_args() {
            args.push(cstr(a)?);
        }
        let mut argv: Vec<*mut libc::c_char> = args.iter().map(|a| a.as_ptr() as *mut _).collect();
        argv.push(std::ptr::null_mut());
        let env = environment(cmd)?;
        let mut envp: Vec<*mut libc::c_char> = env.iter().map(|e| e.as_ptr() as *mut _).collect();
        envp.push(std::ptr::null_mut());
        let dir = cmd.get_current_dir().map(|d| cstr(d.as_os_str())).transpose()?;
        let null = c"/dev/null";

        unsafe {
            let mut attr: libc::posix_spawnattr_t = std::ptr::null_mut();
            check(libc::posix_spawnattr_init(&mut attr))?;
            let mut actions: libc::posix_spawn_file_actions_t = std::ptr::null_mut();
            if let Err(e) = check(libc::posix_spawn_file_actions_init(&mut actions)) {
                libc::posix_spawnattr_destroy(&mut attr);
                return Err(e);
            }
            let result = (|| -> Result<libc::pid_t> {
                // Default signal handling in the child (Forgor ignores SIGPIPE, like every Rust program).
                let mut defaults: libc::sigset_t = 0;
                libc::sigemptyset(&mut defaults);
                libc::sigaddset(&mut defaults, libc::SIGPIPE);
                check(libc::posix_spawnattr_setsigdefault(&mut attr, &defaults))?;
                let mut mask: libc::sigset_t = 0;
                libc::sigemptyset(&mut mask);
                check(libc::posix_spawnattr_setsigmask(&mut attr, &mask))?;
                check(libc::posix_spawnattr_setflags(
                    &mut attr,
                    (libc::POSIX_SPAWN_SETSIGDEF | libc::POSIX_SPAWN_SETSIGMASK) as libc::c_short | POSIX_SPAWN_CLOEXEC_DEFAULT,
                ))?;
                check(responsibility_spawnattrs_setdisclaim(&mut attr, 1))?;

                check(libc::posix_spawn_file_actions_addopen(&mut actions, 0, null.as_ptr(), libc::O_RDONLY, 0))?;
                for (fd, file) in [(1, &out), (2, &err)] {
                    match file {
                        Some(f) => check(libc::posix_spawn_file_actions_adddup2(&mut actions, f.as_raw_fd(), fd))?,
                        None => check(libc::posix_spawn_file_actions_addopen(&mut actions, fd, null.as_ptr(), libc::O_WRONLY, 0))?,
                    }
                }
                if let Some(d) = &dir {
                    check(posix_spawn_file_actions_addchdir_np(&mut actions, d.as_ptr()))?;
                }
                let mut pid: libc::pid_t = 0;
                check(libc::posix_spawn(&mut pid, program.as_ptr(), &actions, &attr, argv.as_ptr(), envp.as_ptr()))?;
                Ok(pid)
            })();
            libc::posix_spawn_file_actions_destroy(&mut actions);
            libc::posix_spawnattr_destroy(&mut attr);
            Ok(Process { pid: result?, status: None })
        }
    }

    /// A pipe whose ends are closed in every other child (so reading ends when this one exits).
    fn pipe() -> Result<(File, File)> {
        let mut fds = [0; 2];
        if unsafe { libc::pipe(fds.as_mut_ptr()) } != 0 {
            return Err(Error::last_os_error());
        }
        for fd in fds {
            unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) };
        }
        Ok(unsafe { (File::from_raw_fd(fds[0]), File::from_raw_fd(fds[1])) })
    }

    /// Starts `cmd` (responsibility disclaimed) and hands back its stdout to read as it comes.
    pub fn spawn_reading(cmd: &mut Command, err: Option<File>) -> Result<(Process, Box<dyn Read + Send>)> {
        let (out_r, out_w) = pipe()?;
        let process = spawn(cmd, Some(out_w), err)?; // the write end closes here: only the child holds it
        Ok((process, Box::new(out_r)))
    }

    /// Starts `cmd` (responsibility disclaimed) with stdout and stderr to read.
    pub(super) fn spawn_piped(cmd: &mut Command) -> Result<(Process, Box<dyn Read + Send>, Box<dyn Read + Send>)> {
        let (out_r, out_w) = pipe()?;
        let (err_r, err_w) = pipe()?;
        let process = spawn(cmd, Some(out_w), Some(err_w))?; // the write ends close here: only the child holds them
        Ok((process, Box::new(out_r), Box::new(err_r)))
    }

    /// Runs `cmd` to the end (responsibility disclaimed) and collects its output.
    pub fn output(cmd: &mut Command) -> Result<Output> {
        let (mut out_r, out_w) = pipe()?;
        let (mut err_r, err_w) = pipe()?;
        let mut process = spawn(cmd, Some(out_w), Some(err_w))?; // the write ends close here: only the child holds them
        let errors = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = err_r.read_to_end(&mut buf);
            buf
        });
        let mut stdout = Vec::new();
        let _ = out_r.read_to_end(&mut stdout);
        let stderr = errors.join().unwrap_or_default();
        let status = process.wait()?;
        Ok(Output { status, stdout, stderr })
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::os::unix::process::ExitStatusExt;

    #[test]
    fn runs_with_its_arguments_directory_and_environment() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "echo \"$FORGOR_TEST $(pwd)\"; echo oops >&2; exit 3"]).current_dir("/tmp").env("FORGOR_TEST", "hi");
        let out = output(&mut cmd).unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "hi /private/tmp");
        assert_eq!(String::from_utf8_lossy(&out.stderr).trim(), "oops");
        assert_eq!(out.status.code(), Some(3));
    }

    extern "C" {
        fn responsibility_get_pid_responsible_for_pid(pid: libc::pid_t) -> libc::pid_t;
    }

    #[test]
    fn macos_holds_the_child_responsible_for_itself() {
        let mut p = spawn(Command::new("/bin/sleep").arg("30"), None, None).unwrap();
        let pid = p.id() as libc::pid_t;
        let responsible = unsafe { responsibility_get_pid_responsible_for_pid(pid) };
        p.kill().unwrap();
        p.wait().unwrap();
        assert_eq!(responsible, pid);
        // A plain spawn stays ours (or whoever is responsible for this test).
        let mut q = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let responsible = unsafe { responsibility_get_pid_responsible_for_pid(q.id() as libc::pid_t) };
        q.kill().unwrap();
        q.wait().unwrap();
        assert_ne!(responsible, q.id() as libc::pid_t);
    }

    #[test]
    fn output_within_gives_up_and_kills() {
        let out = output_within(Command::new("/bin/sh").args(["-c", "echo hi; echo oops >&2"]), std::time::Duration::from_secs(5)).unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "hi");
        assert_eq!(String::from_utf8_lossy(&out.stderr).trim(), "oops");
        let started = std::time::Instant::now();
        let err = output_within(Command::new("/bin/sleep").arg("30"), std::time::Duration::from_millis(300)).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::TimedOut);
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
    }

    #[test]
    fn a_started_process_can_be_watched_and_killed() {
        let mut p = spawn(Command::new("/bin/sleep").arg("30"), None, None).unwrap();
        assert!(p.try_wait().unwrap().is_none());
        p.kill().unwrap();
        assert!(p.wait().unwrap().signal().is_some());
        assert!(p.try_wait().unwrap().is_some());
    }
}
