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
        let post: String?
        let problem: String?
        let verb: String
    }

    struct Done: Decodable {
        let glyph: String
        let verb: String
    }

    struct Leg: Decodable {
        let arrives: String
        // When the leg arrives and leaves, so the line fills on the phone's clock; older payloads carry only the clocks.
        let arrivesAt: Date?
        let arrivesChanged: Bool?
        let departs: String
        let departsAt: Date?
        let departsChanged: Bool?
        let from: String
        let glyph: String
        // The wait before this leg leaves, such as `1 h 20`, at the stop it leaves from.
        let layover: String?
        let position: String?
        // The booked seat, with its coach on a train: `22C`, `Coach 7 · 12C`.
        let seat: String?
        let title: String
        let to: String
    }

    let updatedAt: Date?
    let freshUntil: Date?
    // Minutes the leg underway or next leaves after its booked time, as the server last heard.
    let delay: Double?
    let held: Int?
    let done: Done
    let legs: [Leg]
    let steps: [Step]
}
