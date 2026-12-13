internal import ExpoModulesCore
internal import ExpoUI
import Foundation

final class OpmReader: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(ChapterRingView.self)
    ExpoUIView(ChapterPagerView.self)
    Constant("bundle") { () -> String? in
      #if targetEnvironment(simulator)
      return Bundle.main.bundleIdentifier.map { "\($0).dev" }
      #else
      return Bundle.main.bundleIdentifier
      #endif
    }
  }
}
