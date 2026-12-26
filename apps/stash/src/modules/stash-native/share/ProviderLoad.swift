import Foundation

// URL, text, and file representations from the same provider share its monotonic deadline.
struct ShareProviders {
  let items: [NSItemProvider]
  private var deadlines: [ObjectIdentifier: ContinuousClock.Instant] = [:]
  var timedOut = false

  init(_ context: NSExtensionContext) {
    items = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attachments }.flatMap { $0 }
  }

  mutating func deadline(for provider: NSItemProvider) -> ContinuousClock.Instant {
    let key = ObjectIdentifier(provider)
    if let deadline = deadlines[key] { return deadline }
    let deadline = ContinuousClock.Instant.now + Duration.seconds(20)
    deadlines[key] = deadline
    return deadline
  }
}
