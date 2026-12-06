import Darwin
import ActivityKit
import ExpoModulesCore
import UIKit

public final class TripsActivityModule: Module {
    private var observing: Task<Void, Never>?

    public func definition() -> ModuleDefinition {
        Name("TripsActivity")
        Events("activityToken")

        // The Simulator registers on Apple's sandbox, which the server tells by the `.dev` after the app's bundle id.
        AsyncFunction("device") { () in
            #if targetEnvironment(simulator)
            let bundle = Bundle.main.bundleIdentifier.map { "\($0).dev" }
            #else
            let bundle = Bundle.main.bundleIdentifier
            #endif
            return [
                "bundle": bundle,
                "phone": UIDevice.current.identifierForVendor?.uuidString,
            ]
        }.runOnQueue(.main)

        AsyncFunction("clipboardMetadata") { (classify: Bool, answered: String?) throws -> [String: Any] in
            var boot = timeval()
            var size = MemoryLayout<timeval>.size
            var mib = [CTL_KERN, KERN_BOOTTIME]
            guard sysctl(&mib, 2, &boot, &size, nil, 0) == 0 else { throw CocoaError(.fileReadUnknown) }

            let board = UIPasteboard.general
            let key = "trips.clipboard.answered"
            let defaults = UserDefaults.standard
            if let answered { defaults.set(answered, forKey: key) }
            let id = "\(boot.tv_sec).\(boot.tv_usec):\(board.changeCount)"
            let seen = defaults.string(forKey: key) == id
            var reply: [String: Any] = ["id": id, "answered": seen]
            if classify && !seen {
                if board.hasImages {
                    reply["kind"] = "image"
                } else if board.hasStrings && !board.hasURLs {
                    reply["kind"] = "text"
                }
            }
            return reply
        }.runOnQueue(.main)

        OnStartObserving("activityToken") {
            self.observing = Task { [weak self] in
                if let token = Activity<LiveActivityAttributes>.pushToStartToken {
                    self?.send(token)
                }
                for await token in Activity<LiveActivityAttributes>.pushToStartTokenUpdates {
                    guard !Task.isCancelled else { return }
                    self?.send(token)
                }
            }
        }

        OnStopObserving("activityToken") {
            self.observing?.cancel()
            self.observing = nil
        }
    }

    private func send(_ token: Data) {
        sendEvent("activityToken", ["value": token.map { String(format: "%02x", $0) }.joined()])
    }
}
