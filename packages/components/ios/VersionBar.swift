import SwiftUI

// The app and its server are different versions: what the page says of it, and the act that mends it, if there is one yet.
public struct VersionMismatch: Decodable, Equatable {
  struct Act: Decodable, Equatable {
    var busy: Bool
    var label: String
    var symbol: String
  }

  var act: Act?
  var text: String
}

public extension View {
  // At the page's foot, under its last row, so nothing moves as it comes and goes.
  func versionBar(_ mismatch: VersionMismatch?, update: @escaping () -> Void) -> some View {
    safeAreaBar(edge: .bottom) { if let mismatch { VersionBar(mismatch: mismatch, update: update) } }
  }
}

private struct VersionBar: View {
  let mismatch: VersionMismatch
  let update: () -> Void

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "exclamationmark.triangle").foregroundStyle(Color.odd).accessibilityHidden(true)
      Text(mismatch.text).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
      if let act = mismatch.act {
        Button(action: update) { Text(act.label).monospacedDigit().foregroundStyle(act.busy ? Color.secondary : Color(light: "#ffffff", dark: "#000000")) }
          .buttonStyle(.glassProminent).disabled(act.busy)
      }
    }
    .frame(minHeight: 44)
    .padding(.horizontal, 16)
    .frame(maxWidth: 560)
    .padding(.vertical, 8)
  }
}
