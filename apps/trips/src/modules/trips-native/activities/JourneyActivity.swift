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
                day?.time
            } compactTrailing: {
                day?.place
            } minimal: {
                day?.time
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
        // Its operator can say it arrived before its time.
        if props.phase == "landed" { return [Window(leg: props.legs.count - 1, moment: .over, opens: nil, closes: nil)] }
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
        // iOS would melt one number into the next, and can stop halfway.
        .contentTransition(.identity)
        .transaction { $0.animation = nil }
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
    private func minutes(_ leg: Leg, _ window: Window, size: CGFloat, width: UIFont.Width = .standard, alignment: TextAlignment) -> some View {
        let goal = window.moment == .aboard ? leg.arrivesAt : leg.departsAt
        // As many figures as it starts with, so its unit never moves.
        let figures = String(max(0, Int(goal.timeIntervalSince(max(.now, window.opens ?? .now)) / 60 + 0.5))).count
        return Minutes(goal: goal, size: size, width: width, figures: figures, alignment: alignment).accessibilityLabel { minutes in
            minutes
            if window.moment == .waiting, let late = leg.late { Text("\(late) \(late == 1 ? "minute" : "minutes") late") }
        }
    }

    // MARK: How long and where

    // Where to stand for what comes next: this ride's platform until it leaves, then the next one's, one step ahead, and
    // where the last one gets in.
    private struct Post {
        var label: String
        var value: String?
        var was: String?
        var isLast = false
        // The ride it is for will not run or cannot be reached.
        var isBroken = false
    }

    private func post(_ leg: Leg, _ window: Window) -> Post {
        func told(_ post: JourneyProps.Post?, of leg: Leg, isBroken: Bool = false) -> Post {
            Post(
                label: post?.label ?? Self.label(leg), value: post?.value, was: post?.was,
                isLast: stale || post?.last == true, isBroken: isBroken)
        }
        if window.moment == .waiting { return told(leg.post, of: leg, isBroken: leg.problem != nil) }
        if window.moment == .aboard, props.legs.indices.contains(window.leg + 1) {
            let next = props.legs[window.leg + 1]
            return told(next.post, of: next, isBroken: next.problem != nil)
        }
        // A ride that follows unseen still says where, never the platform this one gets in at.
        if let onward = leg.onward { return told(onward.post, of: leg, isBroken: onward.tone == "error") }
        return told(leg.alights, of: leg)
    }

    private static func label(_ leg: Leg) -> String {
        switch leg.glyph {
        case "airplane", "airplane.arrival": "Gate"
        case "bus": "Bay"
        default: "Platform"
        }
    }

    private static func ink(_ post: Post) -> Color {
        post.isBroken ? .broken : post.value == nil || post.isLast ? .secondary : post.was != nil ? .odd : .primary
    }

    // Three figures, or four in the narrowest face, which is as tall. Only a gate longer than any we have met gets smaller.
    private static func figures(_ value: String) -> some View {
        Text(value)
            .fontWidth(value.count > 3 ? .compressed : .condensed)
            .minimumScaleFactor(value.count > 4 ? 0.4 : 1)
            .fixedSize(horizontal: value.count <= 4, vertical: true)
            .frame(maxWidth: 30)
    }

    // What is asked of whoever looks when no time is left to count.
    private func asks(_ leg: Leg, _ window: Window) -> (symbol: String, words: String)? {
        if let problem = leg.problem { return ("exclamationmark", problem) }
        guard window.moment == .over || props.held != nil else { return nil }
        return (Self.asking.contains(props.done.glyph) ? "exclamationmark" : "checkmark", props.done.verb)
    }

    // How the day ends when there is still something to check.
    private static let asking = ["exclamationmark.triangle.fill", "figure.walk"]

    // Until it is time to go, a ride that leaves late says by how much; from then on the minutes that are left.
    @ViewBuilder
    private func counted<Late: View, Left: View>(
        _ leg: Leg, _ window: Window, @ViewBuilder late: (Int) -> Late, @ViewBuilder left: () -> Left
    ) -> some View {
        if window.moment == .waiting, let minutes = leg.late {
            if leg.goAt > .now { late(minutes).mask { Clock.between(nil, leg.goAt) } }
            left().mask { Clock.between(leg.goAt, nil) }
        } else {
            left()
        }
    }

    // MARK: Held open, and the Lock Screen

    // The same two numbers on the same two sides as closed, over the ride they are about.
    var card: some View {
        now(.top) { leg, window in
            VStack(spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    tinted(leg, window) { hero(leg, window) }.layoutPriority(1)
                    Spacer(minLength: 0)
                    stand(post(leg, window))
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
        if let asks = asks(leg, window) {
            Text(asks.words)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                minutes(leg, window, size: 32, alignment: .trailing)
                Text("min").accessibilityHidden(true)
                if window.moment == .waiting, let late = leg.late {
                    Text("+\(late)").font(.system(size: 20, weight: .bold)).accessibilityHidden(true)
                }
            }
        }
    }

    // Beside words as long as "Check connection" only the platform itself has room.
    private func stand(_ post: Post) -> some View {
        let value = Text(post.value ?? "–").foregroundStyle(Self.ink(post))
        let label = post.isLast && post.value != nil ? "Last \(post.label.lowercased())" : post.label
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Group {
                    Text(label)
                    if let was = post.was { Text(was).strikethrough().accessibilityLabel("was \(was)") }
                }
                .font(.subheadline).foregroundStyle(.secondary)
                value
            }
            value.accessibilityLabel("\(label) \(post.value ?? "not known yet")")
        }
        .accessibilityElement(children: .combine)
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

    // The ride and where to sit; on board, the ride after it and the time there is to change.
    private func facts(_ leg: Leg, _ window: Window) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            if window.moment == .aboard, props.legs.indices.contains(window.leg + 1), let onward = leg.onward {
                let next = props.legs[window.leg + 1]
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Image(systemName: Self.change).font(.system(size: 13, weight: .bold)).accessibilityLabel("Change")
                    Text(onward.text).font(.system(size: 20, weight: .bold))
                }
                .foregroundStyle(Self.ink(onward.tone, else: .primary))
                .layoutPriority(1)
                Spacer(minLength: 0)
                Text(next.from == leg.to ? next.title : "\(next.from) · \(next.title)").font(.system(size: 20, weight: .bold))
            } else {
                Text(leg.title).font(.system(size: 20, weight: .bold)).layoutPriority(1)
                Spacer(minLength: 0)
                if let coach = leg.coach { fact("Coach", coach) }
                if let seat = leg.seat { fact("Seat", seat) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func fact(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(label).font(.subheadline).foregroundStyle(.secondary)
            Text(value).font(.system(size: 20, weight: .bold))
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Closed

    // How long, at the end the Island reads first, and alone beside another app's activity.
    var time: some View {
        now { leg, window in
            tinted(leg, window) {
                if let asks = asks(leg, window) {
                    slot { Self.ask(asks.symbol).accessibilityLabel(asks.words) } sign: { Image(systemName: leg.glyph).accessibilityLabel(leg.title) }
                } else {
                    ZStack {
                        counted(leg, window) { late in
                            slot {
                                Self.figures("+\(late)").accessibilityLabel("\(late) minutes late")
                            } sign: {
                                Image(systemName: "clock.fill").accessibilityLabel(leg.title)
                            }
                        } left: {
                            slot {
                                minutes(leg, window, size: Self.number, width: .condensed, alignment: .center)
                            } sign: {
                                goes(leg, window).accessibilityLabel(leg.title)
                            }
                        }
                    }
                }
            }
        }
    }

    // Where, at the other end.
    var place: some View {
        now { leg, window in
            let post = post(leg, window)
            slot {
                if post.isBroken, window.moment == .aboard {
                    Self.ask("exclamationmark").accessibilityLabel("Check connection")
                } else {
                    Self.figures(post.value?.closedUp ?? "–").accessibilityLabel(post.value ?? "not known yet")
                }
            } sign: {
                sign(post)
            }
            .foregroundStyle(Self.ink(post))
            .accessibilityElement(children: .combine)
        }
    }

    private static let number: CGFloat = 16

    // As tall as the figures it stands in for.
    private static func ask(_ symbol: String) -> some View { Image(systemName: symbol).font(.system(size: 12, weight: .heavy)) }

    // One number over its small sign. Both ends of the Island are one of these in every state, so neither ever moves,
    // shrinks or changes size. Alone beside another app's, all outside a circle 30 points wide is cut: three figures fit
    // it just above the middle, and two small signs beside each other at its foot.
    private func slot<Value: View, Sign: View>(@ViewBuilder _ value: () -> Value, @ViewBuilder sign: () -> Sign) -> some View {
        VStack(spacing: 1) {
            value()
                .font(.system(size: Self.number, weight: .bold).width(.condensed).monospacedDigit())
                .lineLimit(1)
                .frame(width: 30, height: 14)
            sign()
                .font(.system(size: 8, weight: .bold))
                .frame(height: 8)
        }
        .padding(EdgeInsets(top: 5, leading: 0, bottom: 3, trailing: 0))
    }

    private static let change = "arrow.left.arrow.right"

    // What the minutes are for: to leave, to change or to arrive.
    private func goes(_ leg: Leg, _ window: Window) -> some View {
        HStack(spacing: -1) {
            if window.moment == .aboard {
                Image(systemName: "flag.fill")
            } else if leg.changes == true {
                Image(systemName: Self.change)
            } else {
                Image(systemName: leg.glyph)
                Image(systemName: "arrow.right")
            }
        }
        .accessibilityElement(children: .ignore)
    }

    @ViewBuilder
    private func sign(_ post: Post) -> some View {
        switch post.label {
        case "Gate": Image(systemName: "door.left.hand.open").accessibilityLabel(post.label)
        case "Bay": Image(systemName: "signpost.right.fill").accessibilityLabel(post.label)
        default: Rails().stroke(lineWidth: 1.5).frame(width: 10, height: 8).accessibilityLabel(post.label).accessibilityElement()
        }
    }
}

extension String {
    // With the first letter of each word: "A 42" is "A42" and "2 Tronco" is "2T". Every figure stays, as without one it is another gate.
    var closedUp: String {
        let words = split(separator: " ")
        return words.count < 2 ? self : words.map { $0.count > 2 && $0.allSatisfy(\.isLetter) ? $0.prefix(1) : $0 }.joined()
    }
}

// Rails seen from the platform's edge.
private struct Rails: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        for side in [-1.0, 1.0] {
            path.move(to: CGPoint(x: rect.midX + side * rect.width * 0.16, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.midX + side * rect.width * 0.42, y: rect.maxY))
        }
        for (down, half) in [(0.25, 0.26), (0.6, 0.38), (0.95, 0.5)] {
            let y = rect.minY + rect.height * down
            path.move(to: CGPoint(x: rect.midX - rect.width * half, y: y))
            path.addLine(to: CGPoint(x: rect.midX + rect.width * half, y: y))
        }
        return path
    }
}

// The minutes alone, to the nearest. Of the texts the system keeps current by itself, this one writes "14 minutes": the
// word falls on a second line, which is cut off.
private struct Minutes: View {
    let goal: Date
    let size: CGFloat
    let width: UIFont.Width
    let figures: Int
    let alignment: TextAlignment

    var body: some View {
        let font = UIFont.systemFont(ofSize: size, weight: .bold, width: width)
        let end = goal.addingTimeInterval(30)
        Text(.currentDate, format: .timer(countingDownIn: end.addingTimeInterval(-86_400)..<end, showsHours: false, maxFieldCount: 1, maxPrecision: .seconds(60)))
            .font(Font(font).monospacedDigit())
            .lineLimit(2)
            .minimumScaleFactor(1)
            .multilineTextAlignment(alignment)
            .fixedSize(horizontal: false, vertical: true)
            .frame(width: CGFloat(figures) * ("0" as NSString).size(withAttributes: [.font: font]).width, height: font.lineHeight, alignment: .top)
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
