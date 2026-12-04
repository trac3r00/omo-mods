// Keeps the windowed engine's Chrome hidden (as if ⌘H) for as long as it runs: a hidden app's windows never reach the
// screen, yet they keep rendering for the Web tab. Needs no Accessibility permission. Prints "hidden" once macOS reports
// the app hidden (the engine opens no window before that) and exits when that Chrome does.
//   hide-app <pid>
import AppKit

guard CommandLine.arguments.count > 1, let pid = pid_t(CommandLine.arguments[1]) else { exit(2) }
var announced = false
// Chrome registers as an app a moment after it starts.
for _ in 0..<250 where NSRunningApplication(processIdentifier: pid) == nil { RunLoop.current.run(until: Date().addingTimeInterval(0.02)) }
while let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated {
    if app.isHidden {
        if !announced { print("hidden"); fflush(stdout); announced = true }
    } else {
        app.hide()
    }
    RunLoop.current.run(until: Date().addingTimeInterval(0.02))
}
