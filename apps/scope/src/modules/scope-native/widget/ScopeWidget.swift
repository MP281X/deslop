import SwiftUI
import WidgetKit

// The day's runs, drawn on the monitor's own screen.
@main struct ScopeWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("What the apps ran today.") { (scene: FigureScene, _) in
      FigureView(scene: scene) { WidgetIcon { plot(scene, in: $0, $1) }.scaleEffect(1.2) }
    }
  }

  // The screen leans one pixel down for every two across.
  private func plot(_ scene: FigureScene, in context: CGContext, _ ink: (Color) -> CGColor) {
    context.setFillColor(CGColor(red: 0.07, green: 0.07, blue: 0.09, alpha: 1))
    context.addLines(between: [CGPoint(x: 18, y: 13.5), CGPoint(x: 42, y: 25.5), CGPoint(x: 42, y: 41), CGPoint(x: 18, y: 29)])
    context.fillPath()
    for (hour, beat) in scene.beats.enumerated() {
      let tall = max(1, Int((beat.much * 13).rounded()))
      context.setFillColor(ink(Color(health: beat.health, else: WidgetApp.tint)))
      context.fill(CGRect(x: 18 + hour, y: 28 + hour / 2 - tall, width: 1, height: tall))
    }
  }
}
