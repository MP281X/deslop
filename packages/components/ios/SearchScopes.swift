import ExpoModulesCore
import ExpoUI
import SwiftUI

struct SearchScopeOption: Record {
  @Field var id: String = ""
  @Field var label: String = ""
}

// The choices under a search field while it searches, as Mail's mailboxes: the screen keeps the chosen one and hears each choice.
struct SearchScopes: ViewModifier, Record {
  @Field var scopes: [SearchScopeOption] = []
  @Field var selected: String = ""
  var eventDispatcher: EventDispatcher?

  init() {}

  init(from params: Dict, appContext: AppContext, eventDispatcher: EventDispatcher) throws {
    try self = .init(from: params, appContext: appContext)
    self.eventDispatcher = eventDispatcher
  }

  func body(content: Content) -> some View {
    content.searchScopes(
      Binding(get: { selected }, set: { scope in eventDispatcher?(["searchScope": ["scope": scope]]) })
    ) {
      ForEach(scopes, id: \.id) { scope in
        Text(scope.label).tag(scope.id)
      }
    }
  }
}
