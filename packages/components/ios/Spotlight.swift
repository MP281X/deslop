import CoreSpotlight
import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

struct SearchEntry: Record {
  @Field var id: String = ""
  @Field var title: String = ""
}

actor Spotlight {
  private var indexed: [String: String]?

  func replace(_ entries: [SearchEntry]) async throws {
    guard let domain = Bundle.main.bundleIdentifier else { return }
    let next = Dictionary(uniqueKeysWithValues: entries.map { ($0.id, $0.title) })
    guard next != indexed else { return }
    let index = CSSearchableIndex(name: domain, protectionClass: .complete)
    let previous = indexed
    indexed = nil
    // First committed list after launch replaces anything left by an earlier session.
    if let previous, !entries.isEmpty {
      let removed = previous.keys.filter { next[$0] == nil }
      if !removed.isEmpty { try await index.deleteSearchableItems(withIdentifiers: removed) }
    } else {
      try await index.deleteSearchableItems(withDomainIdentifiers: [domain])
    }
    let changed = entries.filter { previous?[$0.id] != $0.title }.map { entry in
      let attributes = CSSearchableItemAttributeSet(contentType: .text)
      attributes.title = entry.title
      let item = CSSearchableItem(uniqueIdentifier: entry.id, domainIdentifier: domain, attributeSet: attributes)
      item.expirationDate = .distantFuture
      return item
    }
    if !changed.isEmpty { try await index.indexSearchableItems(changed) }
    indexed = next
  }
}

// A cold selection may arrive before the router has subscribed.
@MainActor
final class SearchSelection {
  static let shared = SearchSelection()
  private var pending: String?
  private var listener: ((String) -> Void)?

  func open(_ path: String) {
    if let listener { listener(path) } else { pending = path }
  }

  func observe(_ listener: ((String) -> Void)?) {
    self.listener = listener
    if let listener, let pending {
      self.pending = nil
      listener(pending)
    }
  }
}

public final class SpotlightSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    guard userActivity.activityType == CSSearchableItemActionType,
      let path = userActivity.userInfo?[CSSearchableItemActivityIdentifier] as? String
    else { return false }
    SearchSelection.shared.open(path)
    return true
  }
}
