import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state, stale: context.isStale) {
                day.lockScreen
                    .padding(12)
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
                    day?.post.padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    day?.expanded.padding(.horizontal, 6).padding(.top, 4)
                }
            } compactLeading: {
                day?.compactRing
            } compactTrailing: {
                day?.compact
            } minimal: {
                day?.minimal
            }
            .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
        }
    }
}

// The day as the server last told it. A Live Activity is drawn once per update, so every step is drawn and the phone's clock shows the one whose moment is next: the countdown, the step and the line keep running without a push.
private struct Day {
    static let warning = Color(red: 1, green: 210 / 255, blue: 10 / 255)
    private let plain = Color.primary
    private let gray = Color.secondary
    private let active = Color(red: 0.48, green: 0.77, blue: 1)
    private let track = Color.primary.opacity(0.22)

    private typealias Step = JourneyProps.Step
    private typealias Leg = JourneyProps.Leg
    private let props: JourneyProps

    private let stale: Bool

    init?(_ state: LiveActivityAttributes.ContentState, stale: Bool) {
        self.stale = stale
        guard let props = state.journey else { return nil }
        self.props = props
    }

    // When the ring to a step starts draining: the step before it, or for the first three hours before it, when the day's activity opens.
    private func since(_ index: Int) -> Date {
        index > 0 ? min(props.steps[index - 1].at, props.steps[index].at) : props.steps[index].at.addingTimeInterval(-3 * 3600)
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

    var compactRing: some View {
        timed(alignment: .center) { index, step in
            if !stale, let compact = step.compact {
                Text(compact)
                    .font(.system(size: 13, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                    .foregroundStyle(Self.warning)
                    .accessibilityLabel(Text(step.problem ?? step.detail))
            } else {
                ring(index, size: 18)
            }
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 13, weight: .semibold)).foregroundStyle(plain)
        }
        .frame(width: 20, height: 20, alignment: .center)
    }

    // The step's symbol beside the ring, which counts down. The Duo's island stands upright and only 37 points wide, where neither a countdown nor a time fits.
    var compact: some View {
        timed(alignment: .center) { _, step in
            Image(systemName: step.glyph).foregroundStyle(plain)
        } done: {
            Image(systemName: props.done.glyph).foregroundStyle(plain)
        }
        .font(.system(size: 13, weight: .semibold))
        .frame(width: 18, height: 18, alignment: .center)
    }

    var minimal: some View {
        timed(alignment: .center) { index, _ in
            ring(index, size: 20)
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 14, weight: .semibold)).foregroundStyle(plain)
        }
        .frame(width: 22, height: 22, alignment: .center)
    }

    private func leg(_ step: Step) -> Leg {
        props.legs[min(max(step.leg, 0), props.legs.count - 1)]
    }

    private var lastLeg: Leg? {
        if let held = props.held, props.legs.indices.contains(held) { return props.legs[held] }
        if let step = props.steps.last { return leg(step) }
        return props.legs.last
    }

    var service: some View {
        timed { _, step in
            Label(leg(step).title, systemImage: leg(step).glyph)
        } done: {
            Label(lastLeg?.title ?? "", systemImage: props.done.glyph)
        }
        .font(.system(size: 14, weight: .medium))
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    }

    private func boardingPoint(_ step: Step, labelled: Bool) -> some View {
        let label = switch leg(step).glyph {
        case "bus": "Bay"
        case "train.side.front.car": "Platform"
        default: "Gate"
        }
        return HStack(spacing: 4) {
            if stale {
                Text("Check board")
            } else if let post = step.post {
                if labelled { Text(label).accessibilityHidden(true) }
                Text(post)
                    .foregroundStyle(step.detailWarn ? Self.warning : plain)
                    .accessibilityLabel(Text("\(step.detailWarn ? "Changed " : "")\(label) \(post)"))
            } else if !step.detail.isEmpty {
                // Older payloads carry only the combined boarding point and seats.
                Text(step.detail)
            }
        }
        .font(.system(size: 14, weight: .bold))
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    }

    var post: some View {
        timed(alignment: .topTrailing) { _, step in
            boardingPoint(step, labelled: true)
        } done: {
            EmptyView()
        }
    }

    // One segment per leg. Only the segment whose countdown is running lights up.
    private func segment(_ index: Int) -> some View {
        let start = props.steps.last { $0.leg < index }?.at
        let end = props.steps.last { $0.leg == index }?.at
        return ZStack {
            track.frame(height: 1.5)
            if props.held == index {
                active.frame(height: 3)
            } else if let end {
                active
                    .frame(height: 3)
                    .mask { Clock.between(start, end) }
            }
        }
        .frame(minWidth: 7, maxWidth: .infinity)
        .accessibilityHidden(true)
    }

    private func clock(_ time: String, changed: Bool?) -> some View {
        Text(time)
            .monospacedDigit()
            .fontWeight(changed == true ? .bold : .regular)
            .foregroundStyle(changed == true ? Self.warning : gray)
            .accessibilityLabel(Text(changed == true ? "Changed to \(time)" : time))
    }

    private func connection(_ inbound: Leg, _ outbound: Leg) -> String {
        if let first = inbound.position?.split(separator: "/").first.flatMap({ Int($0) }),
           let second = outbound.position?.split(separator: "/").first.flatMap({ Int($0) }), second - first > 1 {
            return "\(inbound.to) … \(outbound.from)"
        }
        return inbound.to == outbound.from ? inbound.to : "\(inbound.to) → \(outbound.from)"
    }

    // At a connection the arrival clock gives way to the onward departure on landing.
    private func stop(_ index: Int, row: Range<Int>) -> some View {
        let inbound = index > row.lowerBound ? props.legs[index - 1] : nil
        let outbound = index < row.upperBound ? props.legs[index] : nil
        let alignment: HorizontalAlignment = inbound == nil ? .leading : outbound == nil ? .trailing : .center
        let dense = props.legs.count > 4
        return VStack(alignment: alignment, spacing: dense ? 1 : 4) {
            Group {
                if let inbound, let outbound {
                    Text(connection(inbound, outbound))
                } else {
                    Text(outbound?.from ?? inbound?.to ?? "")
                }
            }
            .font(.system(size: dense ? 15 : 19, weight: .bold))
            Group {
                if let inbound, props.held == index - 1 {
                    clock(inbound.arrives, changed: inbound.arrivesChanged)
                } else if let inbound, let outbound, let arrival = props.steps.last(where: { $0.leg == index - 1 })?.at {
                    ZStack {
                        clock(inbound.arrives, changed: inbound.arrivesChanged)
                            .mask { Clock.between(nil, arrival) }
                        clock(outbound.departs, changed: outbound.departsChanged)
                            .mask { Clock.after(arrival) }
                    }
                } else if let outbound {
                    clock(outbound.departs, changed: outbound.departsChanged)
                } else if let inbound {
                    clock(inbound.arrives, changed: inbound.arrivesChanged)
                }
            }
            .font(.system(size: dense ? 11 : 13))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .layoutPriority(1)
    }

    private func routeRow(_ range: Range<Int>) -> some View {
        HStack(alignment: .top, spacing: props.legs.count > 3 ? 3 : 6) {
            ForEach(range, id: \.self) { index in
                stop(index, row: range)
                segment(index).padding(.top, props.legs.count > 4 ? 8 : 10)
            }
            stop(range.upperBound, row: range)
        }
    }

    private var route: some View {
        let count = props.legs.count
        return VStack(spacing: 4) {
            if count > 4 {
                routeRow(0..<(count / 2))
                routeRow((count / 2)..<count)
            } else {
                routeRow(0..<count)
            }
        }
    }

    private func countdown(_ step: Step, expanded: Bool) -> some View {
        HStack(spacing: 6) {
            if !step.verb.isEmpty {
                if expanded {
                    Text(step.verb.hasSuffix(" in") ? String(step.verb.dropLast(3)) : step.verb)
                    Spacer(minLength: 0)
                    Text(step.at, style: .relative).bold()
                } else {
                    Text("\(step.verb) \(step.at, style: .relative)").fontWeight(.semibold)
                }
            }
            if !step.detailWarn, let problem = step.problem {
                Text(problem).bold()
            }
        }
        .font(.system(size: 14))
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    }

    var expanded: some View {
        VStack(spacing: 8) {
            route
            timed { _, step in
                countdown(step, expanded: true)
            } done: {
                Text(props.done.verb)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    var lockScreen: some View {
        VStack(spacing: 10) {
            timed { _, step in
                HStack(spacing: 6) {
                    countdown(step, expanded: false)
                    Spacer(minLength: 0)
                    boardingPoint(step, labelled: false)
                }
            } done: {
                Text(props.done.verb)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            route
        }
    }

    // A ring that drains to the step on the phone's own clock.
    private func ring(_ index: Int, size: CGFloat) -> some View {
        ProgressView(timerInterval: since(index)...props.steps[index].at, countsDown: true) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .labelsHidden()
        .progressViewStyle(.circular)
        .tint(plain)
        .frame(width: size, height: size, alignment: .center)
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
