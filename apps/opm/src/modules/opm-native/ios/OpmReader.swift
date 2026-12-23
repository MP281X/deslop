internal import ExpoModulesCore
internal import ExpoUI
import Foundation

final class OpmReader: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(ChapterPagerView.self)
  }
}
