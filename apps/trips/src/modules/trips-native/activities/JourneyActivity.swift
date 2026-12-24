import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state, stale: context.isStale) {
                day.card
                    .padding(16)
                    // Without a tint iOS draws the card opaque black; a clear one gives the system's glass, as other apps' activities have.
                    .activityBackgroundTint(.clear)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let day = Day(context.state, stale: context.isStale)
            return DynamicIsland {
                // One region for the whole card, beside the Duo's camera.
                DynamicIslandExpandedRegion(.leading, priority: 1) {
                    day?.card
                        .frame(width: 318)
                        .padding(.leading, 6)
                }
            } compactLeading: {
                day?.stand
            } compactTrailing: {
                day?.ring
            } minimal: {
                day?.ring
            }
            .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
        }
    }
}

// The day as the server last told it. A Live Activity is drawn once per update, so each leg is drawn for every moment
// it goes through, waiting to board, waiting to leave and on board, and the phone's clock shows the one it is in: the
// next leg takes over at arrival without a push.
// Always the same four things in the same places: the time left, where to stand, which train and seats, and the one
// thing that needs a look.
private struct Day {
    private typealias Leg = JourneyProps.Leg
    private enum Moment { case boarding, leaving, aboard }

    private struct Window {
        let leg: Int
        let moment: Moment
        let opens: Date?
        let closes: Date?
    }

    private let props: JourneyProps
    private let stale: Bool
    private let inks = AppInks.trips

    init?(_ state: LiveActivityAttributes.ContentState, stale: Bool) {
        self.stale = stale
        guard let props = state.journey else { return nil }
        self.props = props
    }

    // MARK: Time

    // Chained, so a missed connection's overlapping estimates never draw two at once: each opens where the one before
    // closes. A leg held past its time keeps waiting to leave, or stays on board, and nothing after it shows.
    private var windows: [Window] {
        var windows: [Window] = []
        var opens: Date?
        for (index, leg) in props.legs.enumerated() {
            let (departs, arrives) = (leg.departsAt, leg.arrivesAt)
            func add(_ moment: Moment, until date: Date?) {
                if let date, let opens, date <= opens { return }
                windows.append(Window(leg: index, moment: moment, opens: opens, closes: date))
                opens = date
            }
            // A leg that will not run says so throughout.
            if leg.problem != nil {
                add(.leaving, until: arrives)
                continue
            }
            if props.held == index {
                add(props.phase == "boarding" ? .leaving : .aboard, until: nil)
                break
            }
            if let boards = leg.boards { add(.boarding, until: min(boards.at, departs)) }
            add(.leaving, until: departs)
            add(.aboard, until: arrives)
        }
        return windows
    }

    @ViewBuilder
    private func now<Content: View, Done: View>(
        alignment: Alignment = .topLeading,
        @ViewBuilder _ content: @escaping (Leg, Moment, Date?) -> Content,
        @ViewBuilder done: () -> Done
    ) -> some View {
        let windows = windows
        ZStack(alignment: alignment) {
                ForEach(Array(windows.enumerated()), id: \.offset) { _, window in
                    content(props.legs[window.leg], window.moment, window.opens).mask {
                        if let closes = window.closes {
                            Clock.between(window.opens, closes)
                        } else if let opens = window.opens {
                            Clock.after(opens)
                        } else {
                            Color.white
                        }
                    }
                }
                if let end = windows.last?.closes { done().mask { Clock.after(end) } }
        }
    }

    // What the leg waits for in this moment: its boarding, its departure or its arrival.
    private func goal(_ leg: Leg, _ moment: Moment) -> Date? {
        switch moment {
        case .boarding: leg.boards?.at
        case .leaving: leg.departsAt
        case .aboard: leg.arrivesAt
        }
    }

    // On board, what matters is the next train: where it leaves, its seats, the time to reach it.
    private func ahead(_ leg: Leg, _ moment: Moment) -> Leg {
        guard moment == .aboard, let index = props.legs.firstIndex(where: { $0.title == leg.title && $0.departs == leg.departs }),
            props.legs.indices.contains(index + 1)
        else { return leg }
        return props.legs[index + 1]
    }

    // MARK: The card

    private func hero(_ leg: Leg, _ moment: Moment) -> some View {
        Group {
            if let problem = leg.problem {
                Text(problem).foregroundStyle(inks.style("error"))
            } else if props.held != nil {
                Text(props.done.verb)
            } else if let goal = goal(leg, moment) {
                Text(.dateRange(endingAt: goal.rounded), format: Date.ComponentsFormatStyle(style: .abbreviated, fields: [.hour, .minute]))
                    .monospacedDigit()
            }
        }
        .font(.system(size: 32, weight: .bold))
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }

    // The booked time struck, then the one that holds.
    private func clock(_ value: String, was: String?) -> some View {
        HStack(spacing: 5) {
            if let was { Text(was).strikethrough().foregroundStyle(.secondary).accessibilityLabel("was \(was)") }
            Text(value).fontWeight(.semibold).foregroundStyle(inks.style(was == nil ? nil : "warning"))
        }
        .monospacedDigit()
    }

    private func leads(_ leg: Leg, _ moment: Moment) -> some View {
        HStack(spacing: 5) {
            switch moment {
            case _ where leg.problem != nil:
                Text("to \(leg.to)").foregroundStyle(.secondary)
                Text(leg.departs).fontWeight(.semibold).monospacedDigit()
            case .boarding:
                Text("to boarding").foregroundStyle(.secondary)
                clock(leg.boards?.clock ?? leg.departs, was: nil)
            case .leaving where props.held != nil:
                Text("to \(leg.to)").foregroundStyle(.secondary).layoutPriority(-1)
                clock(leg.departs, was: leg.departsWas)
            case .leaving:
                Text("to departure").foregroundStyle(.secondary)
                clock(leg.departs, was: leg.departsWas)
            case .aboard:
                Text("to \(leg.to)").foregroundStyle(.secondary).layoutPriority(-1)
                clock(leg.arrives, was: leg.arrivesWas)
            }
        }
        .font(.subheadline)
        .lineLimit(1)
    }

    @ViewBuilder
    private func stands(_ leg: Leg, _ moment: Moment) -> some View {
        let next = ahead(leg, moment)
        if let post = next.post, next.problem == nil, moment != .aboard || next.title != leg.title {
            VStack(alignment: .trailing, spacing: 0) {
                Text(stale ? "–" : post.value ?? "–")
                    .font(.system(size: 32, weight: .bold))
                    .foregroundStyle(inks.style(post.was == nil || stale ? nil : "warning"))
                    .minimumScaleFactor(0.6)
                HStack(spacing: 5) {
                    Text(moment == .aboard ? "Next \(post.label.lowercased())" : post.label)
                    if let was = post.was, !stale { Text(was).strikethrough().accessibilityLabel("was \(was)") }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .accessibilityElement(children: .combine)
        }
    }

    private func note(_ leg: Leg, _ moment: Moment) -> JourneyProps.Note? {
        let note = moment == .aboard ? leg.aboard : leg.ahead
        // A change already lost stays lost, however old the news.
        return stale && note?.tone != "error" ? .init(text: "Not updated, check the board", tone: nil) : note
    }

    var card: some View {
        now { leg, moment, _ in
            let next = ahead(leg, moment)
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 0) {
                        hero(leg, moment)
                        leads(leg, moment)
                    }
                    .accessibilityElement(children: .combine)
                    Spacer(minLength: 0)
                    stands(leg, moment)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Image(systemName: next.glyph).accessibilityHidden(true)
                        Text(next.title)
                        Spacer(minLength: 8)
                        if let places = next.places { Text(places).minimumScaleFactor(0.7) }
                    }
                    .fontWeight(.semibold)
                    if let note = note(leg, moment) {
                        Text(note.text).foregroundStyle(inks.style(note.tone, else: .secondary)).minimumScaleFactor(0.8)
                    }
                }
                .font(.subheadline)
                .lineLimit(1)
            }
        } done: {
            Label(props.done.verb, systemImage: props.done.glyph).font(.title3.weight(.semibold))
        }
        // The card keeps its layout up to the largest standard text size.
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    // MARK: The island at rest

    // Where to stand, or the service's symbol while there is nowhere to go yet.
    var stand: some View {
        now(alignment: .center) { leg, moment, _ in
            let next = ahead(leg, moment)
            if leg.problem != nil {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(inks.style("error"))
            } else if !stale, let post = next.post, let value = post.value, moment != .aboard || next.title != leg.title {
                Text(value).foregroundStyle(inks.style(post.was == nil ? nil : "warning"))
                    .accessibilityLabel("\(post.label) \(value)")
            } else {
                Image(systemName: leg.glyph).accessibilityLabel(leg.title)
            }
        } done: {
            Image(systemName: props.done.glyph)
        }
        .font(.system(size: 15, weight: .bold))
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }

    // The minutes left in a ring that empties with them: over the last hour before a train, over the ride once on it.
    var ring: some View {
        now(alignment: .center) { leg, moment, _ in
            if let goal = goal(leg, moment), leg.problem == nil, props.held == nil {
                let from = moment == .aboard ? leg.departsAt : goal.addingTimeInterval(-3600)
                let late = moment == .aboard ? leg.arrivesWas != nil : leg.departsWas != nil
                ProgressView(timerInterval: min(from, goal.addingTimeInterval(-60))...goal, countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.circular)
                .tint(inks.style(late ? "warning" : nil))
                .overlay { Minutes(goal: goal) }
            } else {
                Image(systemName: leg.glyph).font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(inks.style(leg.problem == nil ? nil : "error"))
            }
        } done: {
            Image(systemName: "checkmark").font(.system(size: 13, weight: .bold))
        }
    }
}

// Half a minute later, as the system counts whole minutes down while Trips rounds them to the nearest.
private extension Date {
    var rounded: Date { addingTimeInterval(30) }
}

// The minutes alone. The system keeps `14m` current but always writes the unit, so the digits end just right of the
// middle and the unit is cut off past them.
private struct Minutes: View {
    let goal: Date

    var body: some View {
        // Three digits are only ever a ride's, and shrink to fit the ring.
        let size: CGFloat = goal.timeIntervalSinceNow >= 5970 ? 9 : 12
        let font = UIFont.monospacedDigitSystemFont(ofSize: size, weight: .bold)
        let digit = ("0" as NSString).size(withAttributes: [.font: font]).width
        let unit = ("m" as NSString).size(withAttributes: [.font: font]).width
        let room: CGFloat = 60
        Text(.dateRange(endingAt: goal.rounded), format: Date.ComponentsFormatStyle(style: .narrow, fields: [.minute]))
            .font(Font(font))
            .lineLimit(1)
            .multilineTextAlignment(.trailing)
            .frame(width: room, alignment: .trailing)
            .mask(alignment: .leading) { Color.white.frame(width: room - unit) }
            .offset(x: digit * (size < 12 ? 1.4 : 0.9) - (room / 2 - unit))
    }
}

// Masks drawn from timer progress bars, the only views a Live Activity redraws on the phone's clock: each bar is thresholded to opaque where it filled and clear elsewhere.
private enum Clock {
    // Opaque once `date` passed.
    static func after(_ date: Date) -> some View {
        GeometryReader { proxy in
            threshold(
                ProgressView(timerInterval: date.addingTimeInterval(-0.5)...date.addingTimeInterval(0.5), countsDown: false) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.linear)
                .tint(.white)
                .frame(width: proxy.size.width + 40)
                .scaleEffect(x: 1, y: max(proxy.size.height, 4))
            )
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
    }

    // Opaque from `start`, or always, until `end`.
    static func between(_ start: Date?, _ end: Date) -> some View {
        ZStack {
            if let start { after(start) } else { Color.white }
            after(end).blendMode(.destinationOut)
        }
        .compositingGroup()
    }

    private static func threshold<Content: View>(_ content: Content) -> some View {
        ZStack {
            Color.black
            content
        }
        .compositingGroup()
        .brightness(-0.25)
        .contrast(20)
        .luminanceToAlpha()
    }
}
