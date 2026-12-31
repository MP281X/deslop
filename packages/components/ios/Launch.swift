import ExpoModulesCore
import UIKit

// When the person opened the app. Taken once, as a newer version starts in the same process and is no launch.
@MainActor enum Launch {
  fileprivate static var began: Date?

  // In milliseconds, none for a start nobody sees, such as one for a share's answer.
  static func take() -> Double? {
    defer { began = nil }
    guard UIApplication.shared.applicationState != .background else { return nil }
    return began.map { $0.timeIntervalSince1970 * 1000 }
  }
}

public final class LaunchDelegate: ExpoAppDelegateSubscriber {
  public func subscriberDidRegister() {
    // iOS may prepare the process long before the app is opened, and holds it short of here until then.
    Launch.began = ProcessInfo.processInfo.environment["ActivePrewarm"] == "1" ? .now : started()
    Battery.watch()
  }
}

// When the system started this process.
private func started() -> Date? {
  var info = kinfo_proc()
  var size = MemoryLayout<kinfo_proc>.stride
  var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
  guard sysctl(&name, UInt32(name.count), &info, &size, nil, 0) == 0 else { return nil }
  let at = info.kp_proc.p_un.__p_starttime
  return Date(timeIntervalSince1970: Double(at.tv_sec) + Double(at.tv_usec) / 1_000_000)
}
