import ExpoModulesCore
import SwiftUI

struct HandoffItem: ViewModifier, Record {
  @Field var url: String = ""
  @Field var title: String = ""
  @State private var activity: NSUserActivity?

  private struct Page: Equatable {
    let url: URL
    let title: String
  }

  func body(content: Content) -> some View {
    let page = URL(string: url).map { Page(url: $0, title: title) }
    return content
      .onChange(of: page, initial: true) { _, page in
        activity?.invalidate()
        guard let page else { activity = nil; return }
        let next = NSUserActivity(activityType: "xyz.mp281x.deslop.openItem")
        next.webpageURL = page.url
        next.title = page.title
        next.isEligibleForHandoff = true
        next.isEligibleForSearch = false
        next.isEligibleForPublicIndexing = false
        activity = next
        next.becomeCurrent()
      }
      .onDisappear {
        activity?.invalidate()
        activity = nil
      }
  }
}
