import SwiftUI

// What the last delete took away, for as long as Undo can bring it back.
public struct UndoOffer: Decodable, Equatable, Sendable {
  // Which delete it takes back, so a press says what it was pressed on.
  let attempt: Int
  let text: String

  // From a view's prop, empty while there is none.
  init?(_ json: String) {
    guard !json.isEmpty, let offer = try? JSONDecoder().decode(Self.self, from: Data(json.utf8)) else { return nil }
    self = offer
  }
}

extension View {
  // The one Undo over a page's foot, under the thumb. It stands while there is something to bring back; a later delete takes its place.
  public func undoBar(_ offer: UndoOffer?, inks: AppInks, foot: CGFloat = 12, undo: @escaping (Int) -> Void) -> some View {
    modifier(UndoBar(offer: offer, inks: inks, foot: foot, undo: undo))
  }
}

private struct UndoBar: ViewModifier {
  let offer: UndoOffer?
  let inks: AppInks
  let foot: CGFloat
  let undo: (Int) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize

  func body(content: Content) -> some View {
    content
      .overlay(alignment: .bottom) {
        if let offer {
          bar(offer)
            // Read before the page it lies over, not after its last line.
            .accessibilityElement(children: .contain)
            .accessibilitySortPriority(1)
            .padding(.horizontal, 16)
            .padding(.bottom, foot)
            .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
        }
      }
      .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: offer)
      .sensoryFeedback(.impact(weight: .light), trigger: offer) { _, next in next != nil }
      .onChange(of: offer) { _, next in
        if let next { AccessibilityNotification.Announcement("\(next.text). Undo is at the foot of the page.").post() }
      }
  }

  private func bar(_ offer: UndoOffer) -> some View {
    HStack(spacing: 12) {
      Text(offer.text)
        .font(.subheadline.weight(.medium))
        .lineLimit(typeSize.isAccessibilitySize ? 3 : 2)
        .contentTransition(.opacity)
      Button("Undo") { undo(offer.attempt) }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(inks.accent)
        .buttonStyle(.plain)
        .padding(.vertical, 14)
        .padding(.horizontal, 16)
        .contentShape(.rect)
        // A press belongs to the offer it began on: another one's button is a new button, there at once.
        .id(offer.attempt)
        .transition(.identity)
    }
    .padding(.leading, 20)
    .frame(minHeight: 48)
    // Filled, as glass here let the page's own words through its line.
    .background(Color(uiColor: .systemGray5), in: .rect(cornerRadius: 24))
    .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(.separator, lineWidth: 0.5) }
    .frame(maxWidth: 420)
  }
}
