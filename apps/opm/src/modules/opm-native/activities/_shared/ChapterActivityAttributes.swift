import ActivityKit
import Foundation

struct ChapterActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let name: String
        let number: String
        let pages: Int
    }

    let url: URL
    // The chapter's first page, which the app saves into the App Group for the activity to draw.
    let cover: URL?
}

// The covers the app saves for its chapter activities, in the App Group the app and the activity share: an activity cannot reach the network, so it draws the file the app left.
enum ChapterCovers {
    // The App Group is named after the app, whose bundle id the activity's own extends.
    private static var group: String? {
        guard var identifier = Bundle.main.bundleIdentifier else { return nil }
        if identifier.hasSuffix(".activities") { identifier.removeLast(".activities".count) }
        return "group.\(identifier)"
    }

    static var folder: URL? {
        group
            .flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }?
            .appendingPathComponent("Covers", isDirectory: true)
    }

    // The series and number a chapter's link names, as `opm://chapter/manga/254` names `manga` and 254.
    static func chapter(_ link: URL) -> (series: String, number: Double)? {
        let parts = link.pathComponents.filter { $0 != "/" }
        guard link.host == "chapter", parts.count == 2, let number = Double(parts[1]) else { return nil }
        return (parts[0], number)
    }

    // A chapter's cover file, named after its link: `manga-254.jpg`.
    static func file(_ link: URL) -> URL? {
        guard let chapter = chapter(link) else { return nil }
        let number = link.pathComponents.last ?? "\(chapter.number)"
        return folder?.appendingPathComponent("\(chapter.series)-\(number).jpg")
    }
}
