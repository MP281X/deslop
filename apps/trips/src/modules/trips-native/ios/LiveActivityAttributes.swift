import ActivityKit
import Foundation

// Trips' APNs start names this type; start, update and end all carry the same content state.
struct LiveActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        // The broadcast channel the server updates the activity on.
        var channel: String?
        var name: String
        var props: String?
    }

    var startedAt: Double?
    var url: String?
}

extension LiveActivityAttributes.ContentState {
    // What the activity draws, or none for a state an older build saved, which the app's restore ends and starts again.
    var journey: JourneyProps? {
        guard name == "JourneyActivity", let json = props else { return nil }
        // APNs' outer state carries a JSON string; its inner dates are Unix milliseconds.
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let journey = try? decoder.decode(JourneyProps.self, from: Data(json.utf8)), !journey.legs.isEmpty else { return nil }
        return journey
    }
}

struct JourneyProps: Decodable {
    struct Step: Decodable {
        let at: Date
        let compact: String?
        let detail: String
        let detailWarn: Bool
        let glyph: String
        let leg: Int
        let problem: String?
        let next: String
        let verb: String
    }

    struct Done: Decodable {
        let glyph: String
        let verb: String
    }

    struct Leg: Decodable {
        let arrives: String
        let departs: String
        let from: String
        let glyph: String
        let position: String?
        let status: String?
        let title: String
        let to: String
    }

    struct Part: Decodable {
        let from: Date
        let moving: Bool
        let to: Date
    }

    struct Line: Decodable {
        let end: Date
        let parts: [Part]
        let start: Date
        let ticks: [Date]
    }

    let updatedAt: Date?
    let freshUntil: Date?
    let done: Done
    let legs: [Leg]
    let line: Line
    let steps: [Step]
}
