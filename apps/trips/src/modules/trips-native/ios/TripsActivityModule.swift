import Darwin
import ActivityKit
import ExpoModulesCore
import QuickLook
import UIKit

public final class TripsActivityModule: Module {
    private var observing: Task<Void, Never>?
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

        AsyncFunction("openDocument") { (base64: String, name: String) throws in
            guard let data = Data(base64Encoded: base64) else { throw CocoaError(.fileReadCorruptFile) }
            let safe = URL(fileURLWithPath: name).lastPathComponent
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(safe.isEmpty ? "ticket" : safe)
            try data.write(to: url, options: .atomic)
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
