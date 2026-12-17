import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state, stale: context.isStale) {
                day.lockScreen
                    .padding(14)
                    // Without a tint iOS draws the card opaque black; a clear one gives the system's glass, as other apps' activities have.
                    .activityBackgroundTint(.clear)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let day = Day(context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    day?.service.padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    day?.countdown(size: 22).padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    day?.journey.padding(.horizontal, 6).padding(.top, 6)
                }
            } compactLeading: {
                day?.compactGlyph
            } compactTrailing: {
                day?.compactMinutes
            } minimal: {
                day?.minimal
            }
            .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
        }
    }
}

// The day as the server last told it. A Live Activity is drawn once per update, so every step is drawn and the phone's clock shows the one whose moment is next: the countdown, the step and the line keep running without a push.
// Its top row is the service, its seat and the countdown to the next step; under it the route as a metro line, its stops as dots with their times, the current leg's number and seat inside the line. Progress is drawn in the text colour; amber is the last hour before a step and a layover underway.
private struct Day {
    static let warning = Color(red: 1, green: 159 / 255, blue: 10 / 255)
    // The countdown shows in the hour before each step; earlier it shows the step's time.
    private static let lastHour: TimeInterval = 3600
    private let plain = Color.primary
    private let gray = Color.secondary
    private let track = Color.primary.opacity(0.25)

    private typealias Step = JourneyProps.Step
    private typealias Leg = JourneyProps.Leg
    private let props: JourneyProps

    private let stale: Bool

    init?(_ state: LiveActivityAttributes.ContentState, stale: Bool) {
        self.stale = stale
        guard let props = state.journey else { return nil }
        self.props = props
    }

    // Each step while it is the next one on the phone's clock, then the end of the day.
    private func timed<Content: View, Done: View>(
        alignment: Alignment = .topLeading,
        @ViewBuilder _ content: @escaping (Int, Step) -> Content,
        @ViewBuilder done: () -> Done
    ) -> some View {
        ZStack(alignment: alignment) {
            ForEach(Array(props.steps.enumerated()), id: \.offset) { index, step in
                content(index, step).mask { Clock.between(index > 0 ? props.steps[index - 1].at : nil, step.at) }
            }
            if let end = props.steps.last?.at {
                done().mask { Clock.after(end) }
            } else {
                done()
            }
        }
    }

    private func leg(_ step: Step) -> Leg {
        props.legs[min(max(step.leg, 0), props.legs.count - 1)]
    }

    private var lastLeg: Leg? {
        if let held = props.held, props.legs.indices.contains(held) { return props.legs[held] }
        if let step = props.steps.last { return leg(step) }
        return props.legs.last
    }

    // When a leg leaves and arrives: its own dates, else the steps on it, so an older payload still fills the line.
    private func departs(_ index: Int) -> Date? {
        props.legs[index].departsAt ?? props.steps.first { $0.leg == index && $0.verb.hasPrefix("Departs") }?.at
    }

    private func arrives(_ index: Int) -> Date? {
        props.legs[index].arrivesAt ?? props.steps.last { $0.leg == index }?.at
    }

    // The words a boarding point is printed with.
    private func postLabel(_ leg: Leg) -> String {
        switch leg.glyph {
        case "bus": "Bay"
        case "train.side.front.car": "Platform"
        default: "Gate"
        }
    }

    // The seat, and the gate or the platform once it is known: a train's coach and platform take the gate's place.
    private func places(_ step: Step) -> some View {
        let leg = leg(step)
        return HStack(spacing: 5) {
            if let seat = leg.seat, !seat.isEmpty {
                Text(seat).foregroundStyle(gray)
            }
            if stale {
                Text("Check board").foregroundStyle(gray)
            } else if let post = step.post {
                Text("\(postLabel(leg)) \(post)")
                    .foregroundStyle(step.detailWarn ? Self.warning : gray)
                    .fontWeight(step.detailWarn ? .bold : .regular)
                    .accessibilityLabel(Text("\(step.detailWarn ? "Changed " : "")\(postLabel(leg)) \(post)"))
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }

    // The glyph, the service's number and its seat: the row the reader checks against the board.
    var service: some View {
        timed { _, step in
            HStack(spacing: 6) {
                Image(systemName: leg(step).glyph)
                Text(leg(step).title).bold().layoutPriority(1)
                places(step)
            }
        } done: {
            Label(lastLeg?.title ?? "", systemImage: props.done.glyph)
        }
        .font(.system(size: 15, weight: .medium))
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    }

    // Time to the next step: its clock until its last hour, then the minutes left in amber; a problem replaces it.
    func countdown(size: CGFloat) -> some View {
        timed(alignment: .topTrailing) { _, step in
            if !step.detailWarn, let problem = step.problem {
                Text(problem).foregroundStyle(Self.warning)
            } else {
                ZStack(alignment: .trailing) {
                    Text(step.at, style: .time)
                        .foregroundStyle(plain)
                        .mask { Clock.between(nil, step.at.addingTimeInterval(-Self.lastHour)) }
                    minutes(to: step.at)
                        .foregroundStyle(Self.warning)
                        .mask { Clock.after(step.at.addingTimeInterval(-Self.lastHour)) }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(step.verb.isEmpty ? step.detail : step.verb))
                .accessibilityValue(Text(step.at, style: .relative))
            }
        } done: {
            Text(props.done.verb).foregroundStyle(gray)
        }
        .font(.system(size: size, weight: .bold))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }

    // Minutes left, kept current by the system: `40 min`, or `2 hr` further out.
    private func minutes(to date: Date) -> Text {
        Text(.currentDate, format: .offset(to: date, allowedFields: [.hour, .minute], maxFieldCount: 1, sign: .never))
    }

    // The Duo's island stands upright and only 37 points wide: the step's glyph on one side, the minutes left on the other.
    var compactGlyph: some View {
        timed(alignment: .center) { _, step in
            Image(systemName: step.problem == nil ? leg(step).glyph : "exclamationmark.triangle.fill")
                .foregroundStyle(step.problem == nil ? plain : Self.warning)
        } done: {
            Image(systemName: props.done.glyph).foregroundStyle(plain)
        }
        .font(.system(size: 13, weight: .semibold))
        .frame(width: 18, height: 18, alignment: .center)
    }

    var compactMinutes: some View {
        timed(alignment: .center) { _, step in
            ZStack {
                minutes(to: step.at)
                    .foregroundStyle(plain)
                    .mask { Clock.between(nil, step.at.addingTimeInterval(-Self.lastHour)) }
                minutes(to: step.at)
                    .foregroundStyle(Self.warning)
                    .mask { Clock.after(step.at.addingTimeInterval(-Self.lastHour)) }
            }
            .accessibilityLabel(Text(step.verb.isEmpty ? step.detail : step.verb))
        } done: {
            EmptyView()
        }
        .font(.system(size: 13, weight: .bold, design: .rounded))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .frame(maxWidth: 37)
    }

    var minimal: some View {
        compactGlyph
    }

    // The stops the line names while `current` is the leg underway or next: every stop for a day of two legs; for a longer one the current leg's two ends and the destination, the stops between folded into `+N`.
    private func stops(_ current: Int) -> (shown: [Int], folded: Int) {
        let last = props.legs.count
        if last <= 2 { return (Array(0...last), 0) }
        let to = min(current + 1, last)
        if to >= last { return ([current, last], 0) }
        return ([current, to, last], last - to - 1)
    }

    // A stop's dot: hollow ahead, filled once the line has reached it.
    private func dot(_ index: Int) -> some View {
        let reached = index == 0 ? nil : arrives(index - 1)
        return ZStack {
            Circle().strokeBorder(plain, lineWidth: 1.5)
            if index == 0 {
                Circle().fill(plain)
            } else if let reached {
                Circle().fill(plain).mask { Clock.after(reached) }
            }
        }
        .frame(width: 8, height: 8)
    }

    // A stop's time: the departure at the first, the arrival at the last; at a connection the arrival, then the layover in amber while it lasts, then the departure.
    private func time(_ index: Int) -> some View {
        let count = props.legs.count
        return Group {
            if index == 0 {
                clock(props.legs[0].departs, changed: props.legs[0].departsChanged)
            } else if index == count {
                clock(props.legs[count - 1].arrives, changed: props.legs[count - 1].arrivesChanged)
            } else if let landed = arrives(index - 1), let leaves = departs(index) {
                ZStack {
                    clock(props.legs[index - 1].arrives, changed: props.legs[index - 1].arrivesChanged)
                        .mask { Clock.between(nil, landed) }
                    Text(props.legs[index].layover ?? props.legs[index].departs)
                        .bold()
                        .foregroundStyle(Self.warning)
                        .mask { Clock.between(landed, leaves) }
                    clock(props.legs[index].departs, changed: props.legs[index].departsChanged)
                        .mask { Clock.after(leaves) }
                }
            } else {
                clock(props.legs[index].departs, changed: props.legs[index].departsChanged)
            }
        }
        .font(.system(size: 12))
        .lineLimit(1)
    }

    private func clock(_ time: String, changed: Bool?) -> some View {
        Text(time)
            .monospacedDigit()
            .fontWeight(changed == true ? .bold : .regular)
            .foregroundStyle(changed == true ? Self.warning : gray)
            .accessibilityLabel(Text(changed == true ? "Changed to \(time)" : time))
    }

    private func name(_ index: Int) -> String {
        index < props.legs.count ? props.legs[index].from : props.legs[props.legs.count - 1].to
    }

    private func stop(_ index: Int, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 3) {
            HStack(spacing: 5) {
                dot(index)
                Text(name(index)).font(.system(size: 15, weight: .bold))
            }
            time(index).padding(.leading, alignment == .leading ? 13 : 0)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .layoutPriority(1)
    }

    // The line of one leg, its number and seat inside it: drawn in the text colour as the leg goes, thin and grey ahead. Only the current leg shows its seat.
    private func segment(_ index: Int, current: Bool) -> some View {
        let leg = props.legs[index]
        return HStack(spacing: 4) {
            rail(index, half: 0)
            HStack(spacing: 3) {
                Text(leg.title).foregroundStyle(current ? plain : gray)
                if current, let seat = leg.seat, !seat.isEmpty {
                    Text("·").foregroundStyle(gray)
                    Text(seat).bold().foregroundStyle(plain)
                }
            }
            .font(.system(size: 11, weight: .medium))
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .fixedSize(horizontal: false, vertical: true)
            rail(index, half: 1)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 1)
        .accessibilityHidden(true)
    }

    // Half of a leg's line, which fills on the phone's clock between the leg's departure and arrival; a leg held past its arrival stays filled.
    @ViewBuilder
    private func rail(_ index: Int, half: Int) -> some View {
        if props.held == index {
            Capsule().fill(plain).frame(minWidth: 6, maxWidth: .infinity).frame(height: 3)
        } else if let from = departs(index), let to = arrives(index), from < to {
            let middle = from.addingTimeInterval(to.timeIntervalSince(from) / 2)
            let start = half == 0 ? from : middle
            let end = half == 0 ? middle : to
            ProgressView(timerInterval: start...end, countsDown: false) {
                EmptyView()
            } currentValueLabel: {
                EmptyView()
            }
            .labelsHidden()
            .progressViewStyle(.linear)
            .tint(plain)
            .frame(minWidth: 6, maxWidth: .infinity)
        } else {
            Capsule().fill(track).frame(minWidth: 6, maxWidth: .infinity).frame(height: 1.5)
        }
    }

    // The folded stops of a long route, a dashed line around their count.
    private func fold(_ count: Int) -> some View {
        HStack(spacing: 3) {
            Capsule().fill(track).frame(minWidth: 4, maxWidth: .infinity).frame(height: 1.5)
            Text("+\(count)").font(.system(size: 11, weight: .medium)).foregroundStyle(gray)
            Capsule().fill(track).frame(minWidth: 4, maxWidth: .infinity).frame(height: 1.5)
        }
        .frame(maxWidth: 60)
        .padding(.top, 1)
        .accessibilityLabel(Text("\(count) more stops"))
    }

    // The route as a metro line for the leg underway or next.
    private func line(_ current: Int) -> some View {
        let (shown, folded) = stops(current)
        return HStack(alignment: .top, spacing: 5) {
            if shown.first ?? 0 > 0 {
                // The stops already passed, as one filled dot.
                Circle().fill(plain).frame(width: 6, height: 6).padding(.top, 5)
                Capsule().fill(plain).frame(width: 10, height: 3).padding(.top, 6)
            }
            ForEach(Array(shown.enumerated()), id: \.offset) { position, index in
                stop(index, alignment: position == 0 ? .leading : position == shown.count - 1 ? .trailing : .center)
                if position < shown.count - 1 {
                    let next = shown[position + 1]
                    if next == index + 1 {
                        segment(index, current: index == current).padding(.top, 4)
                    } else {
                        fold(folded).padding(.top, 4)
                    }
                }
            }
        }
    }

    var journey: some View {
        timed { _, step in
            line(min(max(step.leg, 0), props.legs.count - 1))
        } done: {
            line(props.legs.count - 1)
        }
    }

    var lockScreen: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                service
                Spacer(minLength: 0)
                countdown(size: 24)
            }
            journey
        }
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
