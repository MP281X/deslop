import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let day = Day(context.state) {
                day.card(big: 46, header: true)
                    .padding(15)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let day = Day(context.state)
            return DynamicIsland {
                // What the step is sits beside the camera, as the system's own activities do; the countdown, the day and any problem below it.
                DynamicIslandExpandedRegion(.leading) {
                    day?.label.padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    day?.corner.padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    day?.card(big: 34, header: false).padding(.horizontal, 6)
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
    private let faint = Color.secondary.opacity(0.65)
    private let track = Color.primary.opacity(0.22)

    private let props: Props

    init?(_ state: LiveActivityAttributes.ContentState) {
        guard state.name == "JourneyActivity", let json = state.props else { return nil }
        // APNs' outer state carries a JSON string; its inner dates are Unix milliseconds.
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let props = try? decoder.decode(Props.self, from: Data(json.utf8)) else { return nil }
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

    // The last hour before a step, which a compact countdown fits as "59:59"; before it the compact view shows the step's time.
    private func lastHour(_ step: Step) -> Date {
        step.at.addingTimeInterval(-3599)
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

    // The island's compact side is narrow and sizes a timer badly, so it holds a fixed width: the step's time, then its last hour counted down.
    var compact: some View {
        timed(alignment: .center) { index, step in
            ZStack {
                Text(step.at, style: .time)
                    .mask { Clock.between(nil, lastHour(step)) }
                Text(timerInterval: max(since(index), lastHour(step))...step.at, countsDown: true)
                    .mask { Clock.after(lastHour(step)) }
            }
            .foregroundStyle(tone(step))
        } done: {
            Text(props.done.big)
                .minimumScaleFactor(0.7)
                .foregroundStyle(plain)
        }
        .font(.system(size: 13, weight: .semibold))
        .monospacedDigit()
        .multilineTextAlignment(.center)
        .lineLimit(1)
        .frame(width: 44)
    }

    var minimal: some View {
        timed(alignment: .center) { index, _ in
            ring(index, size: 20)
        } done: {
            Image(systemName: props.done.glyph).font(.system(size: 14, weight: .semibold)).foregroundStyle(plain)
        }
        .frame(width: 22, height: 22, alignment: .center)
    }

    // The step's symbol and what it counts down to.
    var label: some View {
        timed { _, step in
            Label(step.verb, systemImage: step.glyph)
        } done: {
            Label(props.done.verb, systemImage: props.done.glyph)
        }
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(gray)
        .lineLimit(1)
    }

    // The step's moment, or its gate or platform once posted.
    var corner: some View {
        timed(alignment: .topTrailing) { _, step in
            Text(step.corner).foregroundStyle(step.cornerWarn ? Self.warning : gray)
        } done: {
            Text(props.done.corner).foregroundStyle(gray)
        }
        .font(.system(size: 13, weight: .semibold))
        .lineLimit(1)
    }

    func card(big size: CGFloat, header: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if header {
                HStack(spacing: 6) {
                    label
                    Spacer(minLength: 8)
                    corner
                }
            }
            timed { _, step in
                head(size: size) {
                    Text(timerInterval: countdown(step), countsDown: true)
                } side: {
                    Text(step.side)
                }
            } done: {
                head(size: size) {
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

    // The countdown large, and what to know on the way beside it.
    private func head<Big: View, Side: View>(
        size: CGFloat,
        @ViewBuilder big: () -> Big,
        @ViewBuilder side: () -> Side
    ) -> some View {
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

    // Keep first and last labels, and drop any middle label that would collide with its neighbours.
    private func visibleMarks(_ x: (Date) -> CGFloat) -> [(mark: Mark, pos: CGFloat, index: Int)] {
        let positioned = props.line.marks.enumerated().map { (mark: $0.element, pos: x($0.element.at), index: $0.offset) }
        guard positioned.count > 2 else { return positioned }
        let minGap: CGFloat = 34
        var kept: [(mark: Mark, pos: CGFloat, index: Int)] = [positioned[0]]
        let last = positioned[positioned.count - 1]
        for candidate in positioned.dropFirst().dropLast() {
            if candidate.pos - kept[kept.count - 1].pos >= minGap && last.pos - candidate.pos >= minGap {
                kept.append(candidate)
            }
        }
        if last.pos - kept[kept.count - 1].pos >= 18 {
            kept.append(last)
        }
        return kept
    }

    // The whole day on one line: dashed on the ground, solid while moving, lit up to now with a dot at now, all on the phone's clock.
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
            let labels = visibleMarks(x)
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
                        .offset(x: x(tick) - 0.75, y: 15)
                    }
                    dot(13.5, plain, width: width, span: span)
                    dot(8.5, Color.white, width: width, span: span).blendMode(.destinationOut)
                    // Before the day starts and once it ended, the dot rests at the line's ends.
                    rest.mask { Clock.between(nil, props.line.start) }.offset(x: x(props.line.start) - 6.75, y: 20 - 6.75)
                    rest.mask { Clock.after(props.line.end) }.offset(x: x(props.line.end) - 6.75, y: 20 - 6.75)
                }
                .compositingGroup()
                ForEach(labels, id: \.index) { item in
                    let isFirst = item.index == labels.first?.index
                    let isLast = item.index == labels.last?.index && labels.count > 1
                    let alignment: Alignment = isFirst ? .leading : (isLast ? .trailing : .center)
                    let labelWidth: CGFloat = 44
                    let rawX = isFirst ? item.pos - 6 : (isLast ? item.pos - labelWidth + 6 : item.pos - labelWidth / 2)
                    ZStack(alignment: alignment) {
                        Text(item.mark.label).foregroundStyle(faint)
                        Text(item.mark.label).foregroundStyle(plain).mask { Clock.after(item.mark.at) }
                    }
                    .font(.system(size: 10, weight: .semibold))
                    .lineLimit(1)
                    .frame(width: labelWidth, alignment: alignment)
                    .offset(x: min(max(rawX, 0), max(proxy.size.width - labelWidth, 0)), y: 0)
                }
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
