import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state) {
                day.card(big: 46)
                    .padding(15)
                    .activityBackgroundTint(Color.black)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let day = Day(context.state)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    // The island's expanded height is short: a smaller countdown keeps the problem in view.
                    day?.card(big: 30).padding(.horizontal, 6)
                }
            } compactLeading: {
                day?.glyph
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
    private let plain = Color(red: 244 / 255, green: 244 / 255, blue: 244 / 255)
    private let gray = Color(red: 170 / 255, green: 170 / 255, blue: 177 / 255)
    private let faint = Color(red: 142 / 255, green: 142 / 255, blue: 147 / 255)
    private let track = Color(red: 72 / 255, green: 72 / 255, blue: 76 / 255)

    private let props: Props

    init?(_ state: LiveActivityAttributes.ContentState) {
        guard state.name == "JourneyActivity", let json = state.props else { return nil }
        // APNs' outer state carries a JSON string; its inner dates are Unix milliseconds.
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let props = try? decoder.decode(Props.self, from: Data(json.utf8)) else { return nil }
        self.props = props
    }

    // When the countdown to a step begins: the step before it, or for the first an hour before it.
    private func since(_ index: Int) -> Date {
        index > 0 ? min(props.steps[index - 1].at, props.steps[index].at) : props.steps[index].at.addingTimeInterval(-3600)
    }

    // Each step while it is the next one on the phone's clock, then the end of the day.
    private func timed<Content: View, Done: View>(
        @ViewBuilder _ content: @escaping (Int, Step) -> Content,
        @ViewBuilder done: () -> Done
    ) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach(Array(props.steps.enumerated()), id: \.offset) { index, step in
                content(index, step).mask { Clock.between(index > 0 ? props.steps[index - 1].at : nil, step.at) }
            }
            done().mask { Clock.after(props.steps.last?.at ?? .distantPast) }
        }
    }

    private func tone(_ step: Step) -> Color { step.problem == nil ? plain : Self.warning }

    var glyph: some View {
        timed { _, step in
            Image(systemName: step.glyph).font(.system(size: 15, weight: .semibold)).foregroundStyle(plain)
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 15, weight: .semibold)).foregroundStyle(plain)
        }
    }

    var compact: some View {
        timed { index, step in
            // The Duo's island stands upright beside its sidebar, too narrow for the countdown beside the ring.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    Text(timerInterval: since(index)...step.at, countsDown: true)
                        .font(.system(size: 14, weight: .bold))
                        .monospacedDigit()
                        .multilineTextAlignment(.trailing)
                        .frame(maxWidth: 64, alignment: .trailing)
                    ring(index, size: 18)
                }
                VStack(spacing: 4) {
                    Text(timerInterval: since(index)...step.at, countsDown: true)
                        .font(.system(size: 11, weight: .bold))
                        .monospacedDigit()
                        .multilineTextAlignment(.center)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    ring(index, size: 16)
                }
            }
            .foregroundStyle(tone(step))
        } done: {
            Text(props.done.big).font(.system(size: 14, weight: .bold)).lineLimit(1).foregroundStyle(plain)
        }
    }

    var minimal: some View {
        timed { index, _ in
            ring(index, size: 22)
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 15, weight: .semibold)).foregroundStyle(plain)
        }
    }

    func card(big size: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            timed { index, step in
                head(glyph: step.glyph, verb: step.verb, corner: step.corner, warn: step.cornerWarn, size: size) {
                    Text(timerInterval: since(index)...step.at, countsDown: true)
                } side: {
                    Text(step.side)
                }
            } done: {
                head(glyph: props.done.glyph, verb: props.done.verb, corner: props.done.corner, warn: false, size: size) {
                    Text(props.done.big)
                } side: {
                    Text(props.done.side)
                }
            }
            line.frame(height: 30).padding(.top, size > 40 ? 6 : 0)
            if props.steps.contains(where: { $0.problem != nil }) {
                timed { _, step in
                    Text(step.problem ?? "")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Self.warning)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } done: {
                    EmptyView()
                }
                .padding(.top, 4)
            }
        }
    }

    // What the step is and where, the countdown large, and what to know on the way beside it.
    private func head<Big: View, Side: View>(
        glyph: String,
        verb: String,
        corner: String,
        warn: Bool,
        size: CGFloat,
        @ViewBuilder big: () -> Big,
        @ViewBuilder side: () -> Side
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: glyph).font(.system(size: 13, weight: .semibold))
                Text(verb).lineLimit(1)
                Spacer(minLength: 8)
                Text(corner).foregroundStyle(warn ? Self.warning : gray).lineLimit(1)
            }
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(gray)
            HStack(alignment: .lastTextBaseline) {
                big()
                    .font(.system(size: size, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(plain)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Spacer(minLength: 8)
                side()
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(gray)
                    .multilineTextAlignment(.trailing)
                    .lineLimit(2)
                    .fixedSize()
            }
        }
    }

    // A ring that drains to the step on the phone's own clock.
    private func ring(_ index: Int, size: CGFloat) -> some View {
        ProgressView(timerInterval: since(index)...props.steps[index].at, countsDown: true) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .progressViewStyle(.circular)
        .tint(tone(props.steps[index]))
        .frame(width: size, height: size)
    }

    // The whole day on one line: dashed on the ground, solid while moving, lit up to now with a dot at now, all on the phone's clock.
    private var line: some View {
        GeometryReader { proxy in
            let width = proxy.size.width - 16
            let span = max(props.line.end.timeIntervalSince(props.line.start), 1)
            let x = { (date: Date) -> CGFloat in
                CGFloat(min(max(date.timeIntervalSince(props.line.start) / span, 0), 1)) * width + 8
            }
            let shape = Path { path in
                for part in props.line.parts where part.moving {
                    path.addRoundedRect(
                        in: CGRect(x: x(part.from), y: 18, width: max(x(part.to) - x(part.from), 1), height: 4),
                        cornerSize: CGSize(width: 2, height: 2)
                    )
                }
                for part in props.line.parts where !part.moving {
                    var at = x(part.from)
                    while at < x(part.to) {
                        path.addRect(CGRect(x: at, y: 19, width: min(2, x(part.to) - at), height: 2))
                        at += 6
                    }
                }
            }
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
                    .offset(x: x(tick) - 0.75, y: 15)
                }
                ForEach(Array(props.line.marks.enumerated()), id: \.offset) { _, mark in
                    ZStack {
                        Text(mark.label).foregroundStyle(faint)
                        Text(mark.label).foregroundStyle(plain).mask { Clock.after(mark.at) }
                    }
                    .font(.system(size: 10, weight: .semibold))
                    .fixedSize()
                    .frame(width: 40)
                    .offset(x: min(max(x(mark.at) - 20, -12), proxy.size.width - 28), y: 0)
                }
                dot(13.5, plain, width: width, span: span)
                dot(8.5, Color.black, width: width, span: span)
                // Before the day starts and once it ended, the dot rests at the line's ends.
                rest.mask { Clock.between(nil, props.line.start) }.offset(x: x(props.line.start) - 6.75, y: 20 - 6.75)
                rest.mask { Clock.after(props.line.end) }.offset(x: x(props.line.end) - 6.75, y: 20 - 6.75)
            }
        }
    }

    private var rest: some View {
        ZStack {
            Circle().fill(Color.black)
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
                .mask(alignment: .topLeading) { Rectangle().frame(width: width, height: size).offset(y: 20 - size / 2) }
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
        let corner: String
        let cornerWarn: Bool
        let glyph: String
        let problem: String?
        let side: String
        let verb: String
    }

    private struct Done: Decodable {
        let big: String
        let corner: String
        let glyph: String
        let side: String
        let verb: String
    }

    private struct Part: Decodable {
        let from: Date
        let moving: Bool
        let to: Date
    }

    private struct Mark: Decodable {
        let at: Date
        let label: String
    }

    private struct Line: Decodable {
        let end: Date
        let marks: [Mark]
        let parts: [Part]
        let start: Date
        let ticks: [Date]
    }

    private struct Props: Decodable {
        let done: Done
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
