import ActivityKit
internal import ExpoModulesCore
internal import ExpoUI
import Foundation
import ImageIO
import UIKit

final class ChapterActivities: Module {
    private var observing: Task<Void, Never>?
    private var tidying: Task<Void, Never>?

    func definition() -> ModuleDefinition {
        // The chapter's progress ring, drawn by the app's own view.
        ExpoUIView(ChapterRingView.self)
        // The Simulator registers on Apple's sandbox, which the server tells by the `.dev` after the app's bundle id.
        Constant("bundle") { () -> String? in
            #if targetEnvironment(simulator)
            return Bundle.main.bundleIdentifier.map { "\($0).dev" }
            #else
            return Bundle.main.bundleIdentifier
            #endif
        }
        Events("chapterStartToken")

        // Whenever the app runs, including when a pushed start wakes it, each series keeps only its newest chapter's activity, and each activity gets its cover.
        OnCreate {
            self.tidying = Task { @MainActor in
                await Self.tidy()
                for await _ in Activity<ChapterActivityAttributes>.activityUpdates {
                    guard !Task.isCancelled else { return }
                    await Self.tidy()
                }
            }
        }

        OnDestroy {
            self.tidying?.cancel()
            self.tidying = nil
        }

        OnStartObserving("chapterStartToken") {
            self.observing = Task { @MainActor [weak self] in
                guard #available(iOS 17.2, *) else { return }
                let activity = Activity<ChapterActivityAttributes>.self
                if let token = activity.pushToStartToken { self?.publish(token) }
                for await token in activity.pushToStartTokenUpdates {
                    guard !Task.isCancelled else { return }
                    self?.publish(token)
                }
            }
        }

        OnStopObserving("chapterStartToken") {
            self.observing?.cancel()
            self.observing = nil
        }

        AsyncFunction("opened") { (link: String) in
            guard let url = URL(string: link) else { return }
            for activity in Activity<ChapterActivityAttributes>.activities where activity.attributes.url == url {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    private func publish(_ token: Data) {
        sendEvent("chapterStartToken", ["value": token.map { String(format: "%02x", $0) }.joined()])
    }

    // An older chapter's "Out now" never stays beside a newer one of the same series; the covers of chapters no longer announced are deleted.
    @MainActor
    private static func tidy() async {
        let shown = Activity<ChapterActivityAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
        let newest = Dictionary(grouping: shown) { ChapterCovers.chapter($0.attributes.url)?.series ?? "" }
            .compactMapValues { group in
                group.max { (ChapterCovers.chapter($0.attributes.url)?.number ?? 0) < (ChapterCovers.chapter($1.attributes.url)?.number ?? 0) }
            }
        var kept = Set<URL>()
        for activity in shown {
            let series = ChapterCovers.chapter(activity.attributes.url)?.series ?? ""
            if newest[series]?.id != activity.id {
                await activity.end(nil, dismissalPolicy: .immediate)
                continue
            }
            if let file = ChapterCovers.file(activity.attributes.url) { kept.insert(file.standardizedFileURL) }
            await saveCover(activity)
        }
        guard let folder = ChapterCovers.folder,
              let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        else { return }
        for file in files where !kept.contains(file.standardizedFileURL) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    // The cover drawn at the activity's largest size, saved once, then the activity drawn again to show it.
    @MainActor
    private static func saveCover(_ activity: Activity<ChapterActivityAttributes>) async {
        guard let source = activity.attributes.cover,
              let file = ChapterCovers.file(activity.attributes.url),
              !FileManager.default.fileExists(atPath: file.path),
              let loaded = try? await URLSession.shared.data(from: source),
              let picture = await thumbnail(loaded.0)
        else { return }
        do {
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try picture.write(to: file, options: .atomic)
        } catch {
            return
        }
        await activity.update(activity.content)
    }

    // ImageIO draws the page no larger than the cover's 46×64 points at the screen's scale, upright, off the main thread.
    private static func thumbnail(_ data: Data) async -> Data? {
        await Task.detached(priority: .utility) {
            guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
            else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 64 * 3
            ]
            guard let drawn = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
            return UIImage(cgImage: drawn).jpegData(compressionQuality: 0.85)
        }.value
    }
}
