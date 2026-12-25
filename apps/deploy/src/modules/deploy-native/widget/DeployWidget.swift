import SwiftUI
import WidgetKit

// A tower with a lamp for each app, three to a box.
@main struct DeployWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("Which apps are up.") { (scene: FigureScene, _) in
      FigureView(scene: scene) { Tower(lamps: scene.beats) }
    }
  }
}

private struct Tower: View {
  let lamps: [FigureScene.Beat]
  // How much of a box shows under the one above it, in its 64 pixels, of which it fills 40.
  private let step = 13

  var body: some View {
    let floors = max(1, min(4, (lamps.count + 2) / 3))
    let above = step * (floors - 1)
    WidgetIcon(floors: floors, step: step) { context, floor, ink in
      for window in 0..<3 {
        let lamp = floor * 3 + window
        let lit = lamp < lamps.count ? Color(health: lamps[lamp].health, else: Color(red: 1, green: 0.95, blue: 0.8)) : .black.opacity(0.7)
        context.setFillColor(ink(lit))
        context.fill(CGRect(x: 13 + window * 8, y: 30 + window * 4, width: 4, height: 2))
      }
    }
    .scaleEffect(CGFloat(64 + above) / CGFloat(44 + above))
  }
}
