// Lock Agent's screen now, the same as Ctrl-Cmd-Q (login.framework has no public API for it).
// usage: lock          lock; prints SACLockScreenImmediate's return code
//        lock --check  only confirm the call exists on this macOS; locks nothing
import Foundation

let path = "/System/Library/PrivateFrameworks/login.framework/Versions/Current/login"
guard let h = dlopen(path, RTLD_NOW), let sym = dlsym(h, "SACLockScreenImmediate") else {
  print("SACLockScreenImmediate not found"); exit(1)
}
if CommandLine.arguments.dropFirst().first == "--check" { print("lock call available"); exit(0) }
typealias LockFn = @convention(c) () -> Int32
let rc = unsafeBitCast(sym, to: LockFn.self)()
print("lock rc=\(rc)")
exit(rc == 0 ? 0 : 1)
