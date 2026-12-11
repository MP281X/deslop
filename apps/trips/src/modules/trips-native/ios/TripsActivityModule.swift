import Darwin
import ActivityKit
import ExpoModulesCore
import QuickLook
import UIKit

public final class TripsActivityModule: Module {
    private var observing: Task<Void, Never>?
    private var arrivals: Task<Void, Never>?
    private var preview: DocumentPreview?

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

        // The ticket is a file the app keeps, so it opens with no connection.
        AsyncFunction("openDocument") { (url: URL) throws in
            guard url.isFileURL, FileManager.default.fileExists(atPath: url.path) else { throw CocoaError(.fileNoSuchFile) }
            guard let presenter = Self.topViewController() else { throw CocoaError(.fileReadUnknown) }
            let source = DocumentPreview(url: url)
            self.preview = source
            let controller = QLPreviewController()
            controller.dataSource = source
            presenter.present(controller, animated: true)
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

        // A push-to-start can land while the app starts the same channel itself: the later copy ends.
        OnCreate {
            self.arrivals = Task { @MainActor in
                for await _ in Activity<LiveActivityAttributes>.activityUpdates {
                    await Self.endDuplicates()
                }
            }
        }

        OnDestroy {
            self.arrivals?.cancel()
        }

        // iOS drops a running activity on a restart or an update: the app starts again on its channel each one the server still updates and the phone no longer shows, and ends any the server no longer updates or that names no channel. A channel Apple already deleted fails alone.
        AsyncFunction("restoreActivities") { (running: [RunningActivity]) async in
            let wanted = Set(running.map(\.channel))
            var shown = Set<String>()
            for activity in Activity<LiveActivityAttributes>.activities
            where activity.activityState == .active || activity.activityState == .stale {
                if let channel = activity.content.state.channel, wanted.contains(channel) {
                    shown.insert(channel)
                } else {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
            }
            for item in running where !shown.contains(item.channel) {
                _ = try? Activity<LiveActivityAttributes>.request(
                    attributes: LiveActivityAttributes(url: item.url),
                    content: ActivityContent(
                        state: .init(channel: item.channel, name: item.name, props: item.props),
                        staleDate: nil
                    ),
                    pushType: .channel(item.channel)
                )
            }
        }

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

    @MainActor
    private static func endDuplicates() async {
        var seen = Set<String>()
        for activity in Activity<LiveActivityAttributes>.activities
        where activity.activityState == .active || activity.activityState == .stale {
            guard let channel = activity.content.state.channel else { continue }
            if !seen.insert(channel).inserted {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    private func send(_ token: Data) {
        sendEvent("activityToken", ["value": token.map { String(format: "%02x", $0) }.joined()])
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let root = scenes.first { $0.activationState == .foregroundActive }?.windows.first { $0.isKeyWindow }?.rootViewController
            ?? scenes.flatMap(\.windows).first { $0.isKeyWindow }?.rootViewController
        var current = root
        while let presented = current?.presentedViewController {
            current = presented
        }
        return current
    }
}

struct RunningActivity: Record {
    @Field var channel: String = ""
    @Field var name: String = ""
    @Field var props: String = ""
    @Field var url: String = ""
}

private final class DocumentPreview: NSObject, QLPreviewControllerDataSource {
    private let url: URL

    init(url: URL) {
        self.url = url
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
        1
    }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        url as NSURL
    }
}
