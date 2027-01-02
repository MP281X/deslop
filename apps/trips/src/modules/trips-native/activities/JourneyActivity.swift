import ActivityKit
import SwiftUI
import WidgetKit

struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state, stale: context.isStale) {
                day.card
                    .padding(16)
                    // Without a tint iOS draws the card opaque black; a clear one gives the system's glass, as other apps' activities have.
                    .activityBackgroundTint(.clear)
                    .widgetURL(URL(string: context.attributes.url))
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
                day?.glyph
            } compactTrailing: {
                day?.ring()
            } minimal: {
                day?.ring(beside: true)
            }
            .widgetURL(URL(string: context.attributes.url))
        }
    }
}

// The day as the server last told it. A Live Activity is drawn once per update, so each leg is drawn for every moment
// it goes through, waiting and on board, and the phone's clock shows the one it is in: the colour turns and the next leg
// takes over without a push. iOS drops an activity whose drawing takes over 2 MB, and a text that counts by itself takes
// some 25 KB in each place, so each is drawn once and only its colour laid over it.
private struct Day {
    private typealias Leg = JourneyProps.Leg
    private enum Moment { case waiting, aboard, over }

    private struct Window {
        let leg: Int
        let moment: Moment
        let opens: Date?
        let closes: Date?
    }

    private let props: JourneyProps
    private let stale: Bool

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
            func add(_ moment: Moment, until date: Date?) {
                if let date, let opens, date <= opens { return }
                windows.append(Window(leg: index, moment: moment, opens: opens, closes: date))
                opens = date
            }
            // A leg that will not run says so throughout.
            if leg.problem != nil {
                add(.waiting, until: leg.arrivesAt)
                continue
            }
            if props.held == index {
                add(props.phase == "boarding" ? .waiting : .aboard, until: nil)
                return windows
            }
            add(.waiting, until: leg.departsAt)
            add(.aboard, until: leg.arrivesAt)
        }
        windows.append(Window(leg: props.legs.count - 1, moment: .over, opens: opens, closes: nil))
        return windows
    }

    private func now<Content: View>(_ alignment: Alignment = .center, @ViewBuilder _ content: @escaping (Leg, Window) -> Content) -> some View {
        let windows = windows
        // A mask hides nothing from VoiceOver, so it hears only the moment this was drawn in.
        let open = windows.firstIndex { $0.closes.map { $0 > .now } ?? true }
        return ZStack(alignment: alignment) {
            ForEach(Array(windows.enumerated()), id: \.offset) { index, window in
                content(props.legs[window.leg], window)
                    .mask { Clock.between(window.opens, window.closes) }
                    .accessibilityHidden(index != open)
            }
        }
    }

    // Green while there is time and on board, amber from when it is time to go, red when late or not running.
    @ViewBuilder
    private func ink(_ leg: Leg, _ window: Window) -> some View {
        if window.moment == .waiting || leg.problem != nil {
            Self.ink(leg.paces.waiting)
            if leg.paces.going != leg.paces.waiting {
                Self.ink(leg.paces.going).mask { Clock.between(leg.goAt, nil) }
            }
        } else {
            Self.ink("healthy")
        }
    }

    private func tinted<Content: View>(_ leg: Leg, _ window: Window, @ViewBuilder _ content: () -> Content) -> some View {
        content().overlay { ZStack { ink(leg, window) }.blendMode(.sourceAtop) }.compositingGroup()
    }

    private static func ink(_ tone: String?, else ordinary: Color = .secondary) -> Color {
        switch tone {
        case "error": .broken
        case "warning": .odd
        case "healthy": .healthy
        default: ordinary
        }
    }

    // The minutes left, which VoiceOver hears with how late the ride leaves.
    private func minutes(_ leg: Leg, _ window: Window, size: CGFloat, alignment: TextAlignment) -> some View {
        Minutes(goal: goal(leg, window), size: size, alignment: alignment).accessibilityLabel { minutes in
            minutes
            if window.moment == .waiting, let late = leg.late { Text("\(late) \(late == 1 ? "minute" : "minutes") late") }
        }
    }

    // MARK: Held open, and the Lock Screen

    var card: some View {
        now(.top) { leg, window in
            VStack(spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(leg.title).layoutPriority(1)
                    Spacer(minLength: 0)
                    tinted(leg, window) { hero(leg, window) }
                }
                .font(.system(size: 32, weight: .bold))
                tinted(leg, window) { line(leg, window) }.padding(.top, 8).padding(.bottom, 5)
                HStack(spacing: 12) {
                    station(leg.from, leg.departs, was: leg.departsWas)
                    Spacer(minLength: 0)
                    station(leg.to, leg.arrives, was: leg.arrivesWas)
                }
                .font(.subheadline)
                facts(leg, window).padding(.top, 12)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            // A text gives way to a long one beside it, never to the rows above and below.
            .fixedSize(horizontal: false, vertical: true)
        }
        // The card keeps its layout up to the largest standard text size.
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    @ViewBuilder
    private func hero(_ leg: Leg, _ window: Window) -> some View {
        if let problem = leg.problem {
            Text(problem)
        } else if window.moment == .over || props.held != nil {
            Text(props.done.verb)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                minutes(leg, window, size: 32, alignment: .trailing)
                Text("min").accessibilityHidden(true)
            }
        }
    }

    // Whole while waiting, filling from one station to the other on board.
    private func line(_ leg: Leg, _ window: Window) -> some View {
        HStack(spacing: 0) {
            Circle().strokeBorder(lineWidth: 5).frame(width: 20)
            if window.moment == .aboard {
                ProgressView(timerInterval: leg.departsAt...max(leg.departsAt, leg.arrivesAt), countsDown: false) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.linear)
                .tint(.white)
                .scaleEffect(y: 2)
                // The system's bar thickens with larger text.
                .frame(height: 8)
                .clipped()
                .padding(.horizontal, -1)
            } else {
                Rectangle().frame(height: 8).padding(.horizontal, -1)
            }
            Circle().strokeBorder(lineWidth: 5).frame(width: 20).opacity(window.moment == .aboard ? 0.3 : 1)
        }
        .frame(height: 20)
        .accessibilityHidden(true)
    }

    // The booked time struck, then the one that holds.
    private func station(_ name: String, _ clock: String, was: String?) -> some View {
        HStack(spacing: 5) {
            Text(name)
            Group {
                if let was { Text(was).strikethrough().accessibilityLabel("was \(was)") }
                Text(clock).foregroundStyle(was == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(Color.broken))
            }
            .monospacedDigit()
            .layoutPriority(1)
        }
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
    }

    // Where to stand and sit; on board, the coming change first (length and next platform once known), then the next service.
    private func facts(_ leg: Leg, _ window: Window) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if window.moment == .aboard, props.legs.indices.contains(window.leg + 1), let onward = leg.onward {
                let next = props.legs[window.leg + 1]
                if onward.tone == "error" {
                    Text(onward.text).font(.system(size: 20, weight: .bold)).foregroundStyle(Self.ink(onward.tone, else: .primary))
                } else {
                    fact("Change", onward.text, tone: onward.tone)
                }
                if let post = next.post, post.value != nil {
                    Spacer(minLength: 0)
                    self.post(post)
                }
                Spacer(minLength: 0)
                let label = next.from == leg.to ? next.title : "\(next.from) · \(next.title)"
                Text(label).font(.subheadline).foregroundStyle(.secondary)
            } else {
                let post = window.moment == .waiting ? leg.post : nil
                if let post { self.post(post).layoutPriority(1) }
                ForEach([("Coach", leg.coach), ("Seat", leg.seat)].filter { $0.1 != nil }, id: \.0) { label, value in
                    if post != nil || label == "Seat" && leg.coach != nil { Spacer(minLength: 0) }
                    fact(label, value ?? "")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func post(_ post: JourneyProps.Post) -> some View {
        let last = stale || post.last == true
        return fact(last ? "Last \(post.label.lowercased())" : post.label, post.value ?? "–", was: post.was, quiet: last)
    }

    private func fact(_ label: String, _ value: String, was: String? = nil, quiet: Bool = false, tone: String? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(label).font(.subheadline).foregroundStyle(.secondary)
            if let was {
                Text(was).font(.subheadline).strikethrough().foregroundStyle(.secondary).accessibilityLabel("was \(was)")
            }
            Text(value).font(.system(size: 20, weight: .bold)).foregroundStyle(quiet ? .secondary : was != nil ? Color.odd : Self.ink(tone, else: .primary))
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Closed

    var glyph: some View {
        now { leg, window in
            tinted(leg, window) {
                Image(systemName: window.moment == .over ? props.done.glyph : leg.glyph).accessibilityLabel(leg.title)
            }
        }
        .font(.system(size: 17, weight: .bold))
    }

    // The minutes left in a ring that empties with them: over the last hour before it leaves, over the ride on board.
    // Each step takes some 3.5 KB of the 2 MB, so the finest are for the moment underway and the next one, and an update
    // refines the others. Beside another app's activity it is never the finest.
    func ring(beside: Bool = false) -> some View {
        let turn = windows.lazy.compactMap(\.closes).first { $0 > .now }
        return now { leg, window in
            tinted(leg, window) {
                if leg.problem != nil || window.moment == .over || props.held != nil {
                    Ring().overlay {
                        Image(systemName: leg.problem == nil && !Self.asking.contains(props.done.glyph) ? "checkmark" : "exclamationmark")
                            .font(.system(size: 13, weight: .bold))
                            .accessibilityLabel(leg.problem ?? props.done.verb)
                    }
                } else {
                    let goal = goal(leg, window)
                    let from = window.moment == .aboard ? leg.departsAt : goal.addingTimeInterval(-3600)
                    let soon = window.opens.map { $0 <= turn ?? $0 } ?? true
                    Ring(time: DateInterval(start: min(from, goal), end: goal), isFine: soon && !beside).overlay {
                        // A number that opens with three digits is smaller.
                        let most = goal.timeIntervalSince(max(window.opens ?? .now, .now))
                        minutes(leg, window, size: most < 99.5 * 60 ? 13 : 9, alignment: .center)
                    }
                }
            }
        }
        .progressViewStyle(.circular)
        .tint(.white)
        .foregroundStyle(.white)
    }

    // How the day ends when there is still something to check.
    private static let asking = ["exclamationmark.triangle.fill", "figure.walk"]

    private func goal(_ leg: Leg, _ window: Window) -> Date {
        window.moment == .aboard ? leg.arrivesAt : leg.departsAt
    }
}

// The time left, or a whole ring. It empties in steps, each at its moment: the system's own ring is drawn again for every
// frame, all day long.
private struct Ring: View {
    var time: DateInterval?
    var isFine = false

    var body: some View {
        // The system's empty one gives the size and the track.
        ProgressView(value: 0).overlay {
            GeometryReader { proxy in
                let width = proxy.size.width / 10
                Circle().inset(by: width / 2).stroke(lineWidth: width).mask {
                    if let time {
                        Clock.threshold {
                            Color.white
                            gaps(time, in: proxy.size)
                        }
                    } else {
                        Color.white
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func gaps(_ time: DateInterval, in size: CGSize) -> some View {
        let steps = isFine ? 30.0 : 6.0
        let now = Date.now
        // The first two fine steps go together, as one alone is hidden by the ring's round ends. The last step leaves a dot.
        let gaps = (0..<(isFine ? 29 : 6)).map { left in
            (left: Double(left) / steps, from: time.end.addingTimeInterval(-time.duration * (Double(left) + 0.5) / steps))
        }
        if let gone = gaps.first(where: { $0.from <= now }) { Gap(left: gone.left, until: 1).fill(.black) }
        ForEach(gaps.filter { $0.from > now }, id: \.left) { gap in
            Clock.bar(gap.from, in: size).tint(.black).clipShape(Gap(left: gap.left, until: min(gap.left + 2 / steps, 1)))
        }
    }

    // What a step takes away, around the round ends of what stays.
    private struct Gap: Shape {
        let left: Double
        let until: Double

        func path(in rect: CGRect) -> Path {
            let center = CGPoint(x: rect.midX, y: rect.midY)
            func end(_ turn: Double) -> Path {
                let angle = Angle.degrees(turn * 360 - 90).radians
                let middle = CGPoint(x: center.x + rect.width * 0.45 * cos(angle), y: center.y + rect.width * 0.45 * sin(angle))
                return Path(ellipseIn: CGRect(origin: middle, size: .zero).insetBy(dx: -rect.width / 20, dy: -rect.width / 20))
            }
            var path = Path()
            path.move(to: center)
            path.addArc(
                center: center, radius: rect.width, startAngle: .degrees(left * 360 - 90), endAngle: .degrees(until * 360 - 90),
                clockwise: false)
            path.closeSubpath()
            return path.subtracting(end(left)).subtracting(end(0))
        }
    }
}

// The minutes alone, to the nearest. Of the texts the system keeps current by itself, this one writes "14 minutes": the
// word falls on a second line, which is cut off.
private struct Minutes: View {
    let goal: Date
    let size: CGFloat
    let alignment: TextAlignment

    var body: some View {
        let font = UIFont.monospacedDigitSystemFont(ofSize: size, weight: .bold)
        let end = goal.addingTimeInterval(30)
        Text(.currentDate, format: .timer(countingDownIn: end.addingTimeInterval(-86_400)..<end, showsHours: false, maxFieldCount: 1, maxPrecision: .seconds(60)))
            .font(Font(font))
            .lineLimit(2)
            .minimumScaleFactor(1)
            .multilineTextAlignment(alignment)
            .fixedSize(horizontal: false, vertical: true)
            .frame(width: 3 * ("0" as NSString).size(withAttributes: [.font: font]).width, height: font.lineHeight, alignment: .top)
            .clipped()
    }
}

// Masks drawn from timer progress bars, the only views a Live Activity redraws on the phone's clock: each bar is thresholded to opaque where it filled and clear elsewhere.
private enum Clock {
    // Opaque once `date` passed.
    private static func after(_ date: Date) -> some View {
        GeometryReader { proxy in threshold { bar(date, in: proxy.size).tint(.white) } }
    }

    // Filled once `date` passed.
    static func bar(_ date: Date, in size: CGSize) -> some View {
        ProgressView(timerInterval: date.addingTimeInterval(-0.05)...date.addingTimeInterval(0.05), countsDown: false) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .progressViewStyle(.linear)
        .frame(width: size.width + 40)
        .scaleEffect(x: 1, y: max(size.height, 4))
        .frame(width: size.width, height: size.height)
    }

    // Opaque from `start`, or always, until `end`, or for good.
    static func between(_ start: Date?, _ end: Date?) -> some View {
        ZStack {
            if let start { after(start) } else { Color.white }
            if let end { after(end).blendMode(.destinationOut) }
        }
        .compositingGroup()
    }

    static func threshold<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        ZStack {
            Color.black
            content()
        }
        .compositingGroup()
        .brightness(-0.25)
        .contrast(20)
        .luminanceToAlpha()
    }
}
