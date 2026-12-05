import ExpoModulesCore
import SwiftUI

struct RailRingField: Record {
  @Field var symbol: String = ""
  @Field var fill: Double = 0
}

// The rail's pieces, whichever the app gives: its icon (an image as a data URL) as a button, rings and a slider's stops, the first on top, each with an SF Symbol when the app gives them. Picking a stop reports its index.
struct Rail: ViewModifier, Record {
  @Field var icon: String?
  @Field var iconLabel: String = ""
  @Field var rings: [RailRingField] = []
  @Field var stops: [String] = []
  @Field var glyphs: [String] = []
  @Field var selected: Int = 0
  var dispatch: EventDispatcher?

  func body(content: Content) -> some View {
    content.modifier(
      RailBar(
        icon: icon.flatMap(decodeToolbarArtwork),
        iconLabel: iconLabel,
        open: { dispatch?(["railIcon": true]) },
        rings: rings.map { RailRingValue(symbol: $0.symbol, fill: $0.fill) },
        stops: stops,
        glyphs: glyphs,
        selected: selected,
        choose: { dispatch?(["railStop": $0]) }
      ))
  }
}
