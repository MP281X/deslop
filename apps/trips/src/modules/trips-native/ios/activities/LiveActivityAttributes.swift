import ActivityKit
import Foundation

// Trips' APNs start names this type; start, update and end all carry the same content state.
struct LiveActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        // The broadcast channel the server updates the activity on.
        var channel: String
        var name: String
        var props: String?
    }

    var startedAt: Double
    var url: String
}

extension LiveActivityAttributes.ContentState {
    // A start or update carries the journey. An end carries only the channel and name.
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
    struct Done: Decodable {
        let glyph: String
        let verb: String
    }

    // The change to the next leg, in the ink of whether it still works.
    struct Onward: Decodable {
        // Where it is boarded, when that leg is not among these.
        let post: Post?
        let text: String
        let tone: String?
    }

    // The colour of the time left before it is time to go, and from then on.
    struct Paces: Decodable {
        let going: String
        let waiting: String
    }

    // Where to stand, with no value until it is posted.
    struct Post: Decodable {
        let label: String
        let last: Bool?
        let value: String?
        let was: String?
    }

    struct Leg: Decodable {
        // The platform it gets in at, once known.
        let alights: Post?
        let arrives: String
        let arrivesAt: Date
        // The booked clock, only where the one that holds is later.
        let arrivesWas: String?
        // Boarded after a change.
        let changes: Bool?
        let coach: String?
        let departs: String
        let departsAt: Date
        let departsWas: String?
        let from: String
        let glyph: String
        let goAt: Date
        // The minutes it leaves late, shown until it is time to go and then told by VoiceOver.
        let late: Int?
        let onward: Onward?
        let paces: Paces
        let post: Post?
        let problem: String?
        let seat: String?
        let title: String
        let to: String
    }

    let updatedAt: Date?
    let freshUntil: Date?
    let held: Int?
    // Whether a held leg still boards or is under way.
    let phase: String
    let done: Done
    let legs: [Leg]
}
