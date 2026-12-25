import SwiftUI
import WidgetKit

// The day's runs, drawn on the monitor's own screen.
@main struct ScopeWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("What the apps ran today.") { (scene: FigureScene, _) in
      FigureView(scene: scene) { WidgetIcon { plot(scene, in: &$0) } }
    }
  }

  // The screen leans one pixel down for every two across.
  private func plot(_ scene: FigureScene, in context: inout GraphicsContext) {
    let glass = Path { path in
      path.addLines([CGPoint(x: 18, y: 13.5), CGPoint(x: 42, y: 25.5), CGPoint(x: 42, y: 41), CGPoint(x: 18, y: 29)])
      path.closeSubpath()
    }
    context.fill(glass, with: .color(Color(red: 0.07, green: 0.07, blue: 0.09)))
    for (hour, beat) in scene.beats.enumerated() {
      let x = 18 + hour
      let tall = max(1, Int((beat.much * 13).rounded()))
      context.fill(
        Path(CGRect(x: x, y: 28 + hour / 2 - tall, width: 1, height: tall)), with: .color(Color(health: beat.health, else: WidgetApp.tint)))
    }
  }
}
