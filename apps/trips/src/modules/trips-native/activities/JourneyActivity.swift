import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state) {
                day.lockScreen
                    .padding(16)
                    // Without a tint iOS draws the card opaque black; a clear one gives the system's glass, as other apps' activities have.
                    .activityBackgroundTint(.clear)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let day = Day(context.state)
            return DynamicIsland {
                // Where the leg leaves and arrives sit beside the camera, as Apple's own activities put their two ends; the train or flight between them.
                DynamicIslandExpandedRegion(.leading) {
                    day?.from.padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    day?.to.frame(maxWidth: .infinity, alignment: .trailing).padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.center) {
                    day?.service
                }
                DynamicIslandExpandedRegion(.bottom) {
                    day?.progress.padding(.horizontal, 6).padding(.top, 4)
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
    private let track = Color.primary.opacity(0.22)

    private let props: Props

    init?(_ state: LiveActivityAttributes.ContentState) {
        guard state.name == "JourneyActivity", let json = state.props else { return nil }
        // APNs' outer state carries a JSON string; its inner dates are Unix milliseconds.
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let props = try? decoder.decode(Props.self, from: Data(json.utf8)), !props.legs.isEmpty else { return nil }
        self.props = props
    }

    // When the ring to a step starts draining: the step before it, or for the first three hours before it, when the day's activity opens.
    private func since(_ index: Int) -> Date {
        index > 0 ? min(props.steps[index - 1].at, props.steps[index].at) : props.steps[index].at.addingTimeInterval(-3 * 3600)
    }

    // A timer stands still before its range starts, so a countdown's range starts a day out: it runs whenever it shows.
    private func countdown(_ step: Step) -> ClosedRange<Date> {
        step.at.addingTimeInterval(-86400)...step.at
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
            done().mask { Clock.after(props.steps.last?.at ?? .distantPast) }
        }
    }

    private func tone(_ step: Step) -> Color { step.problem == nil ? plain : Self.warning }

    var compactRing: some View {
        timed(alignment: .center) { index, _ in
            ring(index, size: 18)
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 13, weight: .semibold)).foregroundStyle(plain)
        }
        .frame(width: 20, height: 20, alignment: .center)
    }

    // The step's symbol beside the ring, which counts down. The Duo's island stands upright and only 37 points wide, where neither a countdown nor a time fits.
    var compact: some View {
        timed(alignment: .center) { _, step in
            Image(systemName: step.glyph).foregroundStyle(tone(step))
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

    private var lastLeg: Leg? { props.legs.last }

    // One end of the leg: its code large, its time under it.
    private func end(_ code: String, _ time: String, _ alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 1) {
            Text(code)
                .font(.system(size: 26, weight: .bold))
                .foregroundStyle(plain)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            Text(time)
                .font(.system(size: 15, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(gray)
                .lineLimit(1)
        }
    }

    var from: some View {
        timed { _, step in
            end(leg(step).from, leg(step).departs, .leading)
        } done: {
            if let last = lastLeg { end(last.from, last.departs, .leading) }
        }
    }

    var to: some View {
        timed(alignment: .topTrailing) { _, step in
            end(leg(step).to, leg(step).arrives, .trailing)
        } done: {
            if let last = lastLeg { end(last.to, last.arrives, .trailing) }
        }
    }

    // The train or flight, and under it the seat and the gate or platform.
    var service: some View {
        timed(alignment: .top) { _, step in
            VStack(spacing: 2) {
                Label(leg(step).title, systemImage: leg(step).glyph)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(gray)
                if !step.detail.isEmpty {
                    Text(step.detail)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(step.detailWarn ? Self.warning : gray)
                }
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity)
        } done: {
            Label(lastLeg?.title ?? "", systemImage: props.done.glyph)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(gray)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
        }
    }

    // The day's line, then what the countdown is to and the connection after it, then anything wrong.
    var progress: some View {
        VStack(alignment: .leading, spacing: 8) {
            line.frame(height: 20)
            timed { _, step in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        (Text("\(step.verb) ") + Text(step.at, style: .relative))
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(tone(step))
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        Spacer(minLength: 8)
                        Text(step.next)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(gray)
                            .lineLimit(1)
                    }
                    if let problem = step.problem {
                        Text(problem)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Self.warning)
                            .lineLimit(2)
                    }
                }
            } done: {
                Text("\(props.done.verb) \(props.done.at)")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(plain)
            }
        }
    }

    // The Lock Screen draws the island's expanded layout in one column.
    var lockScreen: some View {
        VStack(spacing: 12) {
            HStack(alignment: .top, spacing: 8) {
                from
                service
                to
            }
            progress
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
        .tint(tone(props.steps[index]))
        .frame(width: size, height: size, alignment: .center)
    }

    // The whole day on one line: dotted on the ground, solid while moving, lit up to now with a dot at now, all on the phone's clock.
    private var line: some View {
        GeometryReader { proxy in
            let width = max(proxy.size.width - 16, 1)
            let span = max(props.line.end.timeIntervalSince(props.line.start), 1)
            let x = { (date: Date) -> CGFloat in
                CGFloat(min(max(date.timeIntervalSince(props.line.start) / span, 0), 1)) * width + 8
            }
            let shape = Path { path in
                for part in props.line.parts where part.moving {
                    path.addRoundedRect(
                        in: CGRect(x: x(part.from), y: 8, width: max(x(part.to) - x(part.from), 1), height: 4),
                        cornerSize: CGSize(width: 2, height: 2)
                    )
                }
                for part in props.line.parts where !part.moving {
                    var at = x(part.from)
                    while at < x(part.to) {
                        path.addRect(CGRect(x: at, y: 9, width: min(2, x(part.to) - at), height: 2))
                        at += 6
                    }
                }
            }
            ZStack(alignment: .topLeading) {
                ZStack(alignment: .topLeading) {
                    shape.fill(track)
                    plain
                        .mask(alignment: .topLeading) { Clock.sweep(props.line.start, props.line.end, width: width, lead: 0).offset(x: 8) }
                        .mask { shape }
                    ForEach(Array(props.line.ticks.enumerated()), id: \.offset) { _, tick in
                        ZStack {
                            track
                            plain.mask { Clock.after(tick) }
                        }
                        .frame(width: 1.5, height: 10)
                        .offset(x: x(tick) - 0.75, y: 5)
                    }
                    dot(13.5, plain, width: width, span: span)
                    dot(8.5, Color.white, width: width, span: span).blendMode(.destinationOut)
                    // Before the day starts and once it ended, the dot rests at the line's ends.
                    rest.mask { Clock.between(nil, props.line.start) }.offset(x: x(props.line.start) - 6.75, y: 10 - 6.75)
                    rest.mask { Clock.after(props.line.end) }.offset(x: x(props.line.end) - 6.75, y: 10 - 6.75)
                }
                .compositingGroup()
            }
        }
    }

    private var rest: some View {
        ZStack {
            Circle().fill(Color.white).blendMode(.destinationOut)
            Circle().strokeBorder(plain, lineWidth: 2.5)
        }
        .frame(width: 13.5, height: 13.5)
    }

    // A round mark of `size` centred on now along the line: the part of the day lit between half a dot behind now and half a dot ahead of it, rounded.
    private func dot(_ size: CGFloat, _ color: Color, width: CGFloat, span: TimeInterval) -> some View {
        let lead = TimeInterval(size / 2 / width) * span
        return color.mask(alignment: .topLeading) {
            ZStack(alignment: .topLeading) {
                Color.black
                Color.white.mask(alignment: .topLeading) {
                    ZStack {
                        Clock.sweep(props.line.start, props.line.end, width: width, lead: lead)
                        Clock.sweep(props.line.start, props.line.end, width: width, lead: -lead).blendMode(.destinationOut)
                    }
                    .compositingGroup()
                }
                .frame(width: width, height: 40)
                .mask(alignment: .topLeading) { Rectangle().frame(width: width, height: size).offset(y: 10 - size / 2) }
                .offset(x: 8)
            }
            .compositingGroup()
            .blur(radius: size / 3)
            .contrast(8)
            .luminanceToAlpha()
        }
    }

    private struct Step: Decodable {
        let at: Date
        let detail: String
        let detailWarn: Bool
        let glyph: String
        let leg: Int
        let problem: String?
        let next: String
        let verb: String
    }

    private struct Done: Decodable {
        let at: String
        let glyph: String
        let verb: String
    }

    private struct Leg: Decodable {
        let arrives: String
        let departs: String
        let from: String
        let glyph: String
        let title: String
        let to: String
    }

    private struct Part: Decodable {
        let from: Date
        let moving: Bool
        let to: Date
    }

    private struct Line: Decodable {
        let end: Date
        let parts: [Part]
        let start: Date
        let ticks: [Date]
    }

    private struct Props: Decodable {
        let done: Done
        let legs: [Leg]
        let line: Line
        let steps: [Step]
    }
}

// Masks drawn from timer progress bars, the only views a Live Activity redraws on the phone's clock: each bar is thresholded to opaque where it filled and clear elsewhere.
private enum Clock {
    // Filled from the left up to now along `width`, `lead` seconds ahead.
    static func sweep(_ start: Date, _ end: Date, width: CGFloat, lead: TimeInterval) -> some View {
        threshold(
            ProgressView(
                timerInterval: start.addingTimeInterval(-lead)...max(end, start).addingTimeInterval(-lead),
                countsDown: false
            ) {
                EmptyView()
            } currentValueLabel: {
                EmptyView()
            }
            .progressViewStyle(.linear)
            .tint(.white)
            .frame(width: width)
            .scaleEffect(x: 1, y: 40)
        )
        .frame(width: width, height: 40)
    }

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
