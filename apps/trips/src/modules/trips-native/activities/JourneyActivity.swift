import ActivityKit
import SwiftUI
import UIKit
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state, stale: context.isStale) {
                day.lockScreen
                    .padding(16)
                    // Without a tint iOS draws the card opaque black; a clear one gives the system's glass, as other apps' activities have.
                    .activityBackgroundTint(.clear)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let day = Day(context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    day?.islandService.padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    day?.islandState.padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    day?.islandRoute.padding(.horizontal, 6).padding(.top, 4)
                }
            } compactLeading: {
                day?.compactGlyph
            } compactTrailing: {
                day?.compactArrival
            } minimal: {
                day?.minimal
            }
            .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
        }
    }
}

// The day as the server last told it. A Live Activity is drawn once per update, so each leg is drawn twice, before it
// leaves and on board, and the phone's clock shows the one whose moment it is: the layout flips at departure and the
// next leg takes over at arrival without a push.
// Before a leg leaves its platform or gate is the main number; on board its two ends with the line between them. The
// service, its stations and its seat each show once; times are 24-hour; colour marks only state: amber for late or
// changed, green for on time.
private struct Day {
    static let warning = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 1, green: 0.62, blue: 0.04, alpha: 1)
        : UIColor(red: 0.70, green: 0.36, blue: 0, alpha: 1) })
    static let good = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.19, green: 0.82, blue: 0.35, alpha: 1)
        : UIColor(red: 0.08, green: 0.50, blue: 0.20, alpha: 1) })
    private let plain = Color.primary
    private let gray = Color.secondary

    private typealias Leg = JourneyProps.Leg
    private let props: JourneyProps
    private let stale: Bool

    init?(_ state: LiveActivityAttributes.ContentState, stale: Bool) {
        self.stale = stale
        guard let props = state.journey else { return nil }
        self.props = props
    }

    // MARK: Time

    // When a leg leaves and arrives: its own dates, else the steps on it, so an older payload still flips.
    private func departs(_ index: Int) -> Date? {
        props.legs[index].departsAt ?? props.steps.first { $0.leg == index && $0.verb.hasPrefix("Departs") }?.at
    }

    private func arrives(_ index: Int) -> Date? {
        props.legs[index].arrivesAt ?? props.steps.last { $0.leg == index }?.at
    }

    // Each leg before it leaves and on board, while the phone's clock is in that window, then the end of the day. A leg
    // held past its arrival stays on board, and nothing after it shows.
    private func byLeg<Content: View, Done: View>(
        alignment: Alignment = .topLeading,
        @ViewBuilder _ content: @escaping (Int, Bool) -> Content,
        @ViewBuilder done: () -> Done
    ) -> some View {
        let shown = props.held.map { max(0, min($0, props.legs.count - 1)) } ?? props.legs.count - 1
        // Each leg's window on board, chained so a missed connection's overlapping estimates never draw two legs at once:
        // a leg leaves no earlier than the one before arrives.
        var windows: [(opens: Date?, leaves: Date, lands: Date)] = []
        for index in 0...shown {
            guard let departure = departs(index), let arrival = arrives(index) else { windows = []; break }
            let opens = windows.last?.lands
            let leaves = max(departure, opens ?? departure)
            windows.append((opens, leaves, max(arrival, leaves)))
        }
        return ZStack(alignment: alignment) {
            if let end = windows.last?.lands {
                ForEach(Array(windows.enumerated()), id: \.offset) { index, window in
                    content(index, false).mask { Clock.between(window.opens, window.leaves) }
                    if props.held == index {
                        content(index, true).mask { Clock.after(window.leaves) }
                    } else {
                        content(index, true).mask { Clock.between(window.leaves, window.lands) }
                    }
                }
                if props.held == nil {
                    done().mask { Clock.after(end) }
                }
            } else {
                // A payload without times can't flip on the clock; it shows its first leg as it was sent.
                content(0, false)
            }
        }
    }

    // MARK: Words

    private var changes: String {
        switch props.legs.count {
        case 1: "Direct"
        case 2: "1 change"
        default: "\(props.legs.count - 1) changes"
        }
    }

    // The leg the server's delay belongs to: the one underway or next when it last looked.
    private var current: Int {
        props.held ?? props.steps.first?.leg ?? 0
    }

    // The minutes late, known only for the current leg; a later leg's time is known only to have changed.
    private func lateMinutes(_ index: Int) -> Int? {
        guard index == current, let delay = props.delay, delay >= 1 else { return nil }
        return Int(delay.rounded(.down))
    }

    private func retimed(_ index: Int) -> Bool {
        let leg = props.legs[index]
        return lateMinutes(index) != nil || leg.departsChanged == true || leg.arrivesChanged == true
    }

    // The words a boarding point is printed with.
    private func postLabel(_ leg: Leg) -> String {
        switch leg.glyph {
        case "bus": "Bay"
        case "train.side.front.car": "Platform"
        default: "Gate"
        }
    }

    // The leg's posted gate or platform, and whether it moved.
    private func post(_ index: Int) -> (value: String, changed: Bool)? {
        guard let step = props.steps.last(where: { $0.leg == index && $0.post != nil }), let post = step.post else { return nil }
        return (post, step.detailWarn)
    }

    // What went wrong on the leg, such as a cancellation, which replaces the delay.
    private func problem(_ index: Int) -> String? {
        props.steps.first { $0.leg == index && !$0.detailWarn && $0.problem != nil }?.problem
    }

    // The booked places, each named once: `Coach 8 · 7B` reads as Coach 8 and Seat 7B.
    private func places(_ leg: Leg) -> [(label: String, value: String)] {
        guard let seat = leg.seat, !seat.isEmpty else { return [] }
        return seat.components(separatedBy: " · ").compactMap { part in
            let part = part.trimmingCharacters(in: .whitespaces)
            guard !part.isEmpty else { return nil }
            if let space = part.firstIndex(of: " "), part[..<space].allSatisfy(\.isLetter) {
                return (String(part[..<space]), String(part[part.index(after: space)...]))
            }
            return ("Seat", part)
        }
    }

    // MARK: Pieces

    // A label in grey with its value in bold: `Coach 8`.
    private func labelled(_ label: String, _ value: String, warn: Bool = false) -> some View {
        HStack(spacing: 4) {
            Text(label).foregroundStyle(gray)
            Text(value).fontWeight(.bold).foregroundStyle(warn ? Self.warning : plain)
        }
        .accessibilityElement(children: .combine)
    }

    private func placesRow(_ leg: Leg, post: (value: String, changed: Bool)?) -> some View {
        HStack(spacing: 14) {
            if let post {
                labelled(postLabel(leg), post.value, warn: post.changed)
            }
            ForEach(Array(places(leg).enumerated()), id: \.offset) { _, place in
                labelled(place.label, place.value)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }

    private func pill(_ text: String, _ color: Color) -> some View {
        Text(text)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(color)
            .lineLimit(1)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(color.opacity(0.16), in: .capsule)
    }

    // The leg's state beside its name: a problem, the delay, or on time; a stale report asks to check the board.
    @ViewBuilder
    private func state(_ index: Int) -> some View {
        if stale {
            pill("Check board", gray).accessibilityLabel("Not updated, check the board")
        } else if let problem = problem(index) {
            pill(problem, Self.warning)
        } else if let late = lateMinutes(index) {
            pill("+\(late) min", Self.warning).accessibilityLabel("\(late) minutes late")
        } else if index != current, retimed(index) {
            pill("New time", Self.warning).accessibilityLabel("Time changed")
        } else if index == current {
            pill("On time", Self.good)
        }
    }

    // The service once: its glyph, its number, and how many changes the day has.
    private func service(_ index: Int, showChanges: Bool = true) -> some View {
        let leg = props.legs[index]
        return HStack(spacing: 6) {
            Image(systemName: leg.glyph).accessibilityHidden(true)
            Text(leg.title).fontWeight(.bold).layoutPriority(1)
            if showChanges {
                Text("· \(changes)").foregroundStyle(gray)
            }
        }
        .font(.headline)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .accessibilityElement(children: .combine)
    }

    private func clock(_ text: String, changed: Bool?) -> some View {
        Text(text)
            .monospacedDigit()
            .foregroundStyle(changed == true ? Self.warning : plain)
            .accessibilityLabel(Text(changed == true ? "Changed to \(text)" : text))
    }

    // Time left, kept current by the system: `12 min`, `3 hr, 21 min`.
    private func left(to date: Date) -> Text {
        Text(.currentDate, format: .offset(to: date, allowedFields: [.hour, .minute], maxFieldCount: 2, sign: .never))
    }

    // The leg's line, filling on the phone's clock from departure to arrival.
    @ViewBuilder
    private func rail(_ index: Int) -> some View {
        if props.held == index {
            Capsule().fill(plain).frame(height: 4)
        } else if let from = departs(index), let to = arrives(index), from < to {
            ProgressView(timerInterval: from...to, countsDown: false) {
                EmptyView()
            } currentValueLabel: {
                EmptyView()
            }
            .labelsHidden()
            .progressViewStyle(.linear)
            .tint(plain)
        } else {
            Capsule().fill(plain.opacity(0.25)).frame(height: 4)
        }
    }

    // Both ends of the leg with the line between: times above, stations below, the time left under the line.
    private func route(_ index: Int, timeLeft: Bool) -> some View {
        let leg = props.legs[index]
        return VStack(spacing: 4) {
            HStack(spacing: 10) {
                clock(leg.departs, changed: leg.departsChanged)
                rail(index).accessibilityHidden(true)
                clock(leg.arrives, changed: leg.arrivesChanged)
            }
            .font(.title2.weight(.bold))
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(leg.from).frame(maxWidth: .infinity, alignment: .leading)
                if timeLeft, let lands = arrives(index), props.held != index {
                    Text("\(left(to: lands)) left")
                        .foregroundStyle(gray)
                        .layoutPriority(1)
                }
                Text(leg.to).frame(maxWidth: .infinity, alignment: .trailing)
            }
            .font(.subheadline)
            .lineLimit(1)
            .minimumScaleFactor(0.75)
        }
        .accessibilityElement(children: .combine)
    }

    // Before the leg leaves: its platform or gate as the main number, the departure beside it.
    private func boarding(_ index: Int) -> some View {
        let leg = props.legs[index]
        let posted = post(index)
        return HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 0) {
                Text(postLabel(leg)).font(.subheadline).foregroundStyle(gray)
                Text(stale ? "—" : posted?.value ?? "—")
                    .font(.system(size: 40, weight: .bold))
                    .foregroundStyle(posted?.changed == true && !stale ? Self.warning : plain)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(Text(posted.map { "\($0.changed ? "Changed to " : "")\(postLabel(leg)) \($0.value)" }
                ?? "\(postLabel(leg)) not posted yet"))
            Spacer(minLength: 12)
            VStack(alignment: .trailing, spacing: 0) {
                if let leaves = departs(index) {
                    Text("Departs in \(left(to: leaves))").font(.subheadline).foregroundStyle(gray)
                }
                clock(leg.departs, changed: leg.departsChanged)
                    .font(.system(size: 40, weight: .bold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
            .accessibilityElement(children: .combine)
        }
    }

    // MARK: Lock Screen

    private func card(_ index: Int, onBoard: Bool) -> some View {
        let leg = props.legs[index]
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center) {
                service(index)
                Spacer(minLength: 8)
                state(index)
            }
            if onBoard {
                route(index, timeLeft: true)
            } else {
                boarding(index)
            }
            Divider()
            HStack {
                placesRow(leg, post: nil)
                if !onBoard {
                    Spacer(minLength: 8)
                    HStack(spacing: 4) {
                        Text(leg.to).foregroundStyle(gray)
                        clock(leg.arrives, changed: leg.arrivesChanged).fontWeight(.bold)
                    }
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .accessibilityElement(children: .combine)
                }
            }
            .font(.subheadline)
        }
    }

    private var ended: some View {
        let last = props.legs[props.legs.count - 1]
        return HStack {
            Label(last.title, systemImage: props.done.glyph).font(.headline)
            Spacer(minLength: 8)
            Text(props.done.verb).font(.headline).foregroundStyle(gray)
        }
    }

    var lockScreen: some View {
        byLeg { index, onBoard in
            card(index, onBoard: onBoard)
        } done: {
            ended
        }
        // The Lock Screen card keeps its layout up to the largest standard text size.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    // MARK: Dynamic Island

    // The Duo's island is narrower than a regular one, so its regions drop what fits elsewhere.
    var islandService: some View {
        byLeg { index, _ in
            Narrow { service(index) } narrow: { service(index, showChanges: false) }
        } done: {
            Label(props.legs[props.legs.count - 1].title, systemImage: props.done.glyph).font(.headline)
        }
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    var islandState: some View {
        byLeg(alignment: .topTrailing) { index, _ in
            state(index)
        } done: {
            Text(props.done.verb).font(.subheadline).foregroundStyle(gray)
        }
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    var islandRoute: some View {
        byLeg { index, onBoard in
            let leg = props.legs[index]
            VStack(alignment: .leading, spacing: 6) {
                route(index, timeLeft: false)
                // The places, then the time left, as far as the island's width allows.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 14) {
                        placesRow(leg, post: onBoard ? nil : post(index))
                        countdown(index, onBoard: onBoard)
                    }
                    placesRow(leg, post: onBoard ? nil : post(index))
                }
                .font(.subheadline)
            }
        } done: {
            EmptyView()
        }
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    @ViewBuilder
    private func countdown(_ index: Int, onBoard: Bool) -> some View {
        if onBoard, let lands = arrives(index), props.held != index {
            Text("\(left(to: lands)) left").foregroundStyle(gray).lineLimit(1)
        } else if !onBoard, let leaves = departs(index) {
            Text("Departs in \(left(to: leaves))").foregroundStyle(gray).lineLimit(1)
        }
    }

    // Compact: the leg's glyph, and its arrival with the delay.
    var compactGlyph: some View {
        byLeg(alignment: .center) { index, _ in
            Image(systemName: problem(index) == nil ? props.legs[index].glyph : "exclamationmark.triangle.fill")
                .foregroundStyle(problem(index) == nil ? plain : Self.warning)
        } done: {
            Image(systemName: props.done.glyph).foregroundStyle(plain)
        }
        .font(.system(size: 13, weight: .semibold))
        .frame(width: 18, height: 18)
        .accessibilityHidden(true)
    }

    var compactArrival: some View {
        byLeg(alignment: .center) { index, _ in
            let leg = props.legs[index]
            let late = lateMinutes(index)
            HStack(spacing: 4) {
                Text(leg.arrives)
                    .foregroundStyle(late != nil || leg.arrivesChanged == true ? Self.warning : plain)
                if let late {
                    Narrow { Text("+\(late)′").foregroundStyle(Self.warning) } narrow: { EmptyView() }
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("Arrives \(leg.arrives)\(late.map { ", \($0) minutes late" } ?? "")"))
        } done: {
            EmptyView()
        }
        .font(.system(size: 13, weight: .bold, design: .rounded))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }

    // Minimal: the glyph inside a ring that fills over the leg, amber while late.
    var minimal: some View {
        byLeg(alignment: .center) { index, _ in
            let leg = props.legs[index]
            let late = retimed(index) || problem(index) != nil
            if let from = departs(index), let to = arrives(index), from < to {
                ProgressView(timerInterval: from...to, countsDown: false) {
                    EmptyView()
                } currentValueLabel: {
                    Image(systemName: leg.glyph).font(.system(size: 10, weight: .semibold))
                }
                .progressViewStyle(.circular)
                .tint(late ? Self.warning : plain)
                .accessibilityLabel(Text(leg.title))
            } else {
                Image(systemName: leg.glyph)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(late ? Self.warning : plain)
                    .accessibilityLabel(Text(leg.title))
            }
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 13, weight: .semibold))
        }
    }
}

// The wide form, or the narrow one where the island is limited in width, as on the Duo; before iOS 27 always the wide.
private struct Narrow<Wide: View, Small: View>: View {
    let wide: Wide
    let small: Small

    init(@ViewBuilder _ wide: () -> Wide, @ViewBuilder narrow: () -> Small) {
        self.wide = wide()
        self.small = narrow()
    }

    var body: some View {
        if #available(iOS 27.0, *) {
            LimitedWidth(wide: wide, small: small)
        } else {
            wide
        }
    }
}

@available(iOS 27.0, *)
private struct LimitedWidth<Wide: View, Small: View>: View {
    let wide: Wide
    let small: Small
    @Environment(\.isDynamicIslandLimitedInWidth) private var limited

    var body: some View {
        if limited { small } else { wide }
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
