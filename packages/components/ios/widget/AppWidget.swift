import SwiftUI
import WidgetKit

// What a new app starts with, until it has a widget of its own in src/modules/<app>-native/widget.
@main struct AppWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("How it stands now.") { (scene: FigureScene, _) in
      FigureView(scene: scene) { WidgetIcon() }
    }
  }
}
