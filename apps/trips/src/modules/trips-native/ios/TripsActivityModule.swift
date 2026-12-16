import ActivityKit
import ExpoModulesCore
import PassKit
import PDFKit
import UIKit

public final class TripsActivityModule: Module {
    private var observing: Task<Void, Never>?
    private var arrivals: Task<Void, Never>?
    private var transfer: TransferLocation?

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

        AsyncFunction("checkDistance") { (latitude: Double, longitude: Double, name: String) throws in
            try MainActor.assumeIsolated {
                guard UIApplication.shared.applicationState == .active,
                      let presenter = Self.topViewController() else { throw CocoaError(.userCancelled) }
                self.transfer = TransferLocation(latitude: latitude, longitude: longitude, name: name, presenter: presenter)
            }
        }.runOnQueue(.main)

        // The ticket is a file the app keeps, so it opens with no connection: a Wallet pass as itself, to add or show, PDFs and images in a zoomable view in this process.
        AsyncFunction("openDocument") { (url: URL) throws in
            guard url.isFileURL, FileManager.default.fileExists(atPath: url.path) else { throw CocoaError(.fileNoSuchFile) }
            guard let presenter = Self.topViewController() else { throw CocoaError(.fileReadUnknown) }
            if url.pathExtension == "pkpass" {
                let pass = try PKPass(data: Data(contentsOf: url))
                guard let controller = PKAddPassesViewController(pass: pass) else { throw CocoaError(.featureUnsupported) }
                presenter.present(controller, animated: true)
                return
            }
            let document: PDFDocument
            if url.pathExtension == "jpg" {
                guard let image = UIImage(contentsOfFile: url.path), let page = PDFPage(image: image) else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                document = PDFDocument()
                document.insert(page, at: 0)
            } else {
                guard let pdf = PDFDocument(url: url), pdf.pageCount > 0 else { throw CocoaError(.fileReadCorruptFile) }
                document = pdf
            }
            let ticket = UIViewController()
            let preview = PDFView()
            preview.document = document
            preview.autoScales = true
            // Keep the entire code clear of the Duo's side toolbar in either pose.
            ticket.view.backgroundColor = .systemGroupedBackground
            preview.translatesAutoresizingMaskIntoConstraints = false
            ticket.view.addSubview(preview)
            let area = ticket.view.safeAreaLayoutGuide
            NSLayoutConstraint.activate([
                preview.leadingAnchor.constraint(equalTo: area.leadingAnchor),
                preview.trailingAnchor.constraint(equalTo: area.trailingAnchor),
                preview.topAnchor.constraint(equalTo: area.topAnchor),
                preview.bottomAnchor.constraint(equalTo: area.bottomAnchor)
            ])
            ticket.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak ticket] _ in
                ticket?.dismiss(animated: true)
            })
            ticket.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .action, primaryAction: UIAction { [weak ticket] _ in
                let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                share.popoverPresentationController?.sourceItem = ticket?.navigationItem.rightBarButtonItem
                ticket?.present(share, animated: true)
            })
            let controller = UINavigationController(rootViewController: ticket)
            controller.modalPresentationStyle = .fullScreen
            controller.modalTransitionStyle = .crossDissolve
            presenter.present(controller, animated: true)
        }.runOnQueue(.main)

        // The bookings the share sheet queued: what the server took since the last look, and what still waits.
        AsyncFunction("settleShares") { () async throws -> [String: Any] in
            try await PendingShares.shared.settle()
        }

        AsyncFunction("retryShare") { (id: String) async throws in
            try await PendingShares.shared.retry(id)
        }

        AsyncFunction("dropShare") { (id: String) async throws in
            try await PendingShares.shared.drop(id)
        }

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

        // A phone can miss a broadcast or lose the whole activity while offline.
        AsyncFunction("restoreActivities") { (running: [RunningActivity]) async throws in
            var shown = Set<String>()
            for activity in Activity<LiveActivityAttributes>.activities
            where activity.activityState == .active || activity.activityState == .stale {
                guard let channel = activity.content.state.channel, activity.content.state.journey != nil,
                      let item = running.first(where: { $0.channel == channel }) else {
                    await activity.end(nil, dismissalPolicy: .immediate)
                    continue
                }
                shown.insert(channel)
                let content = item.content
                // A broadcast can reach the phone before its receipt is committed on the server.
                if let shown = activity.content.state.journey?.updatedAt,
                   (content.state.journey?.updatedAt ?? .distantPast) < shown { continue }
                if activity.content.state != content.state || activity.activityState == .stale {
                    await activity.update(content)
                }
            }
            var refused: [String] = []
            for item in running where !shown.contains(item.channel) {
                do {
                    _ = try Activity<LiveActivityAttributes>.request(
                        attributes: LiveActivityAttributes(startedAt: item.startedAt, url: item.url),
                        content: item.content,
                        pushType: .channel(item.channel)
                    )
                } catch {
                    refused.append("\(item.channel): \(error.localizedDescription)")
                }
            }
            if !refused.isEmpty {
                throw NSError(
                    domain: "Trips",
                    code: 0,
                    userInfo: [NSLocalizedDescriptionKey: "iOS did not start \(refused.joined(separator: "; "))"]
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
        // A handover can arrive before APNs delivers the old channel's end, even out of order.
        let running = Activity<LiveActivityAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }.sorted {
            if $0.attributes.startedAt == $1.attributes.startedAt { return $0.id < $1.id }
            return ($0.attributes.startedAt ?? 0) > ($1.attributes.startedAt ?? 0)
        }
        for activity in running.dropFirst() {
            await activity.end(nil, dismissalPolicy: .immediate)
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
    @Field var startedAt: Double = 0
    @Field var url: String = ""

    var content: ActivityContent<LiveActivityAttributes.ContentState> {
        let state = LiveActivityAttributes.ContentState(channel: channel, name: name, props: props)
        return ActivityContent(state: state, staleDate: state.journey?.freshUntil)
    }
}
