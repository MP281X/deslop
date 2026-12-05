import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JourneyActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            if let journey = Journey(context.state) {
                journey.banner
                    .activityBackgroundTint(Journey.background)
                    .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
            }
        } dynamicIsland: { context in
            let journey = Journey(context.state)
            let island = journey?.island
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    if island == nil {
                        journey?.what(28).padding(.leading, 6)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if island == nil {
                        journey?.when(28).padding(.trailing, 6)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if let island {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                TripsMark(size: 20)
                                Text(island.title)
                                    .font(.system(size: 14, weight: .bold))
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                            }
                            if let detail = island.detail {
                                Text(detail).foregroundStyle(.secondary)
                            }
                            if !island.footer.isEmpty {
                                Text(island.footer)
                            }
                        }
                        .font(.system(size: 12, weight: .medium))
                        .monospacedDigit()
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 4)
                    } else if let journey {
                        VStack(alignment: .leading, spacing: 8) {
                            journey.bar
                            journey.details
                        }
                        .padding(.horizontal, 12)
                        .padding(.top, 2)
                    }
                }
            } compactLeading: {
                if island != nil {
                    TripsMark(size: 22)
                } else {
                    journey?.location
                }
            } compactTrailing: {
                if let island {
                    Text(island.value)
                        .font(.system(size: 14, weight: .bold))
                        .monospacedDigit()
                        .foregroundStyle(island.warning ? Journey.warning : Color.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .accessibilityLabel(island.title)
                } else {
                    journey?.ring
                }
            } minimal: {
                if island != nil {
                    TripsMark(size: 20)
                } else {
                    journey?.ring
                }
            }
            .widgetURL(context.attributes.url.flatMap(URL.init(string:)))
        }
    }
}

// The Trips mark on the neutral tile every logo sits on.
private struct TripsMark: View {
    let size: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.25, style: .continuous)
            .fill(Color(white: 0.17))
            .frame(width: size, height: size)
            .overlay { Image("TripsMark").resizable().interpolation(.none).padding(size * 0.1) }
            .accessibilityLabel("Trips")
    }
}

private struct Journey {
    static let warning = Color(red: 1, green: 210 / 255, blue: 10 / 255)
    static let background = Color.black
    private let plain = Color(red: 244 / 255, green: 244 / 255, blue: 244 / 255)
    private let gray = Color(red: 170 / 255, green: 170 / 255, blue: 177 / 255)

    private let props: Props

    init?(_ state: LiveActivityAttributes.ContentState) {
        guard state.name == "JourneyActivity", let json = state.props else { return nil }
        // APNs' outer state carries a JSON string; its inner dates are Unix milliseconds.
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let props = try? decoder.decode(Props.self, from: Data(json.utf8)) else { return nil }
        self.props = props
    }

    var island: Island? { props.island }

    var banner: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(alignment: .bottom, spacing: 12) {
                what(34)
                Spacer()
                when(34)
            }
            bar
            details
        }
        .padding(16)
    }

    func what(_ size: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 6) {
                TripsMark(size: 18)
                label(props.label)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(props.value)
                    .font(.system(size: size, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(plain)
                    .opacity(props.pending ? 0.35 : 1)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .fixedSize(horizontal: false, vertical: true)
                if let was = props.was { struck(was, size: size / 2) }
            }
        }
        .layoutPriority(1)
    }

    func when(_ size: CGFloat) -> some View {
        VStack(alignment: .trailing, spacing: 1) {
            label(props.until).lineLimit(1)
            Group {
                if let deadline = props.deadline {
                    Text(timerInterval: min(.now, deadline)...deadline, countsDown: true)
                        .multilineTextAlignment(.trailing)
                        .frame(maxWidth: size * 3.7, alignment: .trailing)
                } else {
                    Text(props.untilValue)
                }
            }
            .font(.system(size: size, weight: .medium))
            .monospacedDigit()
            .foregroundStyle(plain)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
        }
    }

    var bar: some View {
        HStack(spacing: 4) {
            ForEach(0..<4) { index in
                Group {
                    if index == props.segment {
                        ProgressView(timerInterval: interval(props.segmentSince, props.segmentUntil), countsDown: false) {
                            EmptyView()
                        } currentValueLabel: {
                            EmptyView()
                        }
                    } else {
                        ProgressView(value: index < props.segment ? 1.0 : 0.0)
                    }
                }
                .progressViewStyle(.linear)
                .tint(plain)
                .frame(maxWidth: .infinity)
            }
        }
    }

    var details: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(props.small)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(gray)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .layoutPriority(1)
                Spacer()
                HStack(spacing: 6) {
                    Text(props.note)
                        .font(.system(size: 13, weight: .medium))
                        .monospacedDigit()
                        .foregroundStyle(props.noteTone == .warn ? tint(.warn) : gray)
                        .lineLimit(1)
                    if let was = props.noteWas { struck(was, size: 13) }
                }
                .fixedSize()
            }
            if let problem = props.problem {
                HStack(spacing: 7) {
                    Image(systemName: "circle.fill").font(.system(size: 8))
                    Text(problem).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                }
                .foregroundStyle(tint(props.tone))
            }
        }
    }

    @ViewBuilder var location: some View {
        if let gate = props.gate {
            Text(gate)
                .font(.system(size: 14, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .foregroundStyle(plain)
        } else {
            Image(systemName: props.symbol)
                .font(.system(size: 15))
                .foregroundStyle(plain)
        }
    }

    var ring: some View {
        Group {
            if let deadline = props.deadline {
                ProgressView(timerInterval: interval(props.since, deadline), countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
            } else {
                ProgressView(value: 1.0)
            }
        }
        .progressViewStyle(.circular)
        .tint(tint(props.tone))
        .frame(width: 22, height: 22)
    }

    private func interval(_ start: Date, _ end: Date) -> ClosedRange<Date> {
        min(start, end)...end
    }

    private func label(_ text: String) -> some View {
        Text(text).font(.system(size: 13, weight: .semibold)).foregroundStyle(gray)
    }

    private func struck(_ text: String, size: CGFloat) -> some View {
        Text(text)
            .font(.system(size: size, weight: .medium))
            .monospacedDigit()
            .foregroundStyle(gray)
            .strikethrough()
    }

    private func tint(_ tone: Tone) -> Color {
        switch tone {
        case .bad: Color(red: 1, green: 129 / 255, blue: 122 / 255)
        case .warn: Self.warning
        case .good, .info, .plain: plain
        }
    }

    private enum Tone: String, Decodable {
        case bad, good, info, plain, warn
    }

    struct Island: Decodable {
        let title: String
        let detail: String?
        let footer: String
        let value: String
        let warning: Bool
    }

    private struct Props: Decodable {
        let island: Island?
        let deadline: Date?
        let gate: String?
        let label: String
        let note: String
        let noteTone: Tone
        let noteWas: String?
        let pending: Bool
        let problem: String?
        let segment: Int
        let segmentSince: Date
        let segmentUntil: Date
        let since: Date
        let small: String
        let symbol: String
        let tone: Tone
        let until: String
        let untilValue: String
        let value: String
        let was: String?
    }
}
