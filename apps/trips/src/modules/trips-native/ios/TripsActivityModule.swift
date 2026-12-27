import ActivityKit
import ExpoModulesCore
import PassKit
import Synchronization
import UIKit

// Expo’s Module is not Sendable. Its two observation tasks are protected by mutexes.
public final class TripsActivityModule: Module, @unchecked Sendable {
    private let observing = Synchronization.Mutex<Task<Void, Never>?>(nil)
    private let arrivals = Synchronization.Mutex<Task<Void, Never>?>(nil)

    public func definition() -> ModuleDefinition {
        Name("TripsActivity")
        Events("activityToken")

        // The Simulator registers on Apple's sandbox, which the server tells by the `.dev` after the app's bundle id.
        Constant("bundle") { () -> String? in
            #if targetEnvironment(simulator)
            return Bundle.main.bundleIdentifier.map { "\($0).dev" }
            #else
            return Bundle.main.bundleIdentifier
            #endif
        }

        AsyncFunction("openDocument") { (url: URL) throws in
            try MainActor.assumeIsolated {
                guard url.isFileURL, url.pathExtension == "pkpass",
                      let presenter = Self.topViewController() else { throw CocoaError(.fileReadUnknown) }
                let pass = try PKPass(data: Data(contentsOf: url))
                guard let controller = PKAddPassesViewController(pass: pass) else { throw CocoaError(.featureUnsupported) }
                presenter.present(controller, animated: true)
            }
        }.runOnQueue(.main)

        // A push-to-start can land while the app starts the same channel itself: the later copy ends.
        OnCreate {
            let updates = Task {
                for await _ in Activity<LiveActivityAttributes>.activityUpdates {
                    await Self.endDuplicates()
                }
            }
            self.arrivals.withLock { $0 = updates }
        }

        OnDestroy {
            self.arrivals.withLock { $0?.cancel(); $0 = nil }
            self.observing.withLock { $0?.cancel(); $0 = nil }
        }

        // A phone can miss a broadcast or lose the whole activity while offline.
        AsyncFunction("restoreActivities") { (snapshot: ActivitySnapshot?) async throws in
            // A nil snapshot is an explicit sign-out. Otherwise a push may have crossed
            // even an empty server answer. Both dates are from the server, not this phone.
            let running = snapshot?.running ?? []
            let present = Self.present
            if let snapshot, snapshot.overtaken(by: present) { return }
            var shown = Set<String>()
            for activity in present {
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
                // Ending or updating can suspend across a push-to-start.
                if let snapshot, snapshot.overtaken(by: Self.present) { return }
                do {
                    _ = try Activity<LiveActivityAttributes>.request(
                        attributes: LiveActivityAttributes(startedAt: item.startedAt, url: item.url),
                        content: item.content,
                        pushType: .channel(item.channel)
                    )
                } catch {
                    refused.append(error.localizedDescription)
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

        OnStartObserving("activityToken") { [self] in
            let tokens = Task { [weak self] in
                if let token = Activity<LiveActivityAttributes>.pushToStartToken {
                    self?.send(token)
                }
                for await token in Activity<LiveActivityAttributes>.pushToStartTokenUpdates {
                    guard !Task.isCancelled else { return }
                    self?.send(token)
                }
            }
            self.observing.withLock { $0?.cancel(); $0 = tokens }
        }

        OnStopObserving("activityToken") {
            self.observing.withLock { $0?.cancel(); $0 = nil }
        }
    }

    private static var present: [Activity<LiveActivityAttributes>] {
        Activity<LiveActivityAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
    }

    private static func endDuplicates() async {
        // A handover can arrive before APNs delivers the old channel's end, even out of order.
        let running = present.sorted {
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

    @MainActor private static func topViewController() -> UIViewController? {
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

struct ActivitySnapshot: Record {
    @Field var asOf: Double = 0
    @Field var running: [RunningActivity] = []

    func overtaken(by activities: [Activity<LiveActivityAttributes>]) -> Bool {
        activities.contains { activity in
            guard let start = activity.attributes.startedAt else { return false }
            return start >= asOf || running.contains { $0.startedAt < start }
        }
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
