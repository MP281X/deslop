import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// A save over everything, as Photos shows a picture: its pictures one at a time on black, a swipe turning to the next, a pinch or
// double tap zooming in, and ✕ or a swipe down closing it back into its tile. At the foot stand its post, its delete and, while
// it is stuck, why and another try.
struct PhotoViewer: View {
  let save: OpenedSave
  let accent: Color
  let zoom: Namespace.ID
  let act: (String) -> Void
  let close: () -> Void
  // The key of the picture shown. Only a swipe that settles changes it; when the phone folds or turns, or the save gains or
  // loses another picture, the strip goes back to it.
  @State private var shown: String
  @State private var place: ScrollPosition
  // Whether the swipe under way may still turn the page: one the fold or a changed list cut short may not.
  @State private var turning = false
  @State private var zoomed = false
  @State private var asking = false
  @State private var sideways = false

  init(save: OpenedSave, accent: Color, zoom: Namespace.ID, act: @escaping (String) -> Void, close: @escaping () -> Void) {
    self.save = save
    self.accent = accent
    self.zoom = zoom
    self.act = act
    self.close = close
    let first = save.pictures.indices.contains(save.opens) ? save.pictures[save.opens] : ""
    _shown = State(initialValue: first)
    _place = State(initialValue: ScrollPosition(id: first))
  }

  private var pictures: [String] { save.pictures }
  private var at: Int { pictures.firstIndex(of: shown) ?? 0 }

  var body: some View {
    ZStack {
      Color.black.ignoresSafeArea().onGeometryChange(for: Bool.self) { $0.size.width > $0.size.height } action: { sideways = $0 }
      if pictures.isEmpty { face } else { strip.ignoresSafeArea() }
      VStack(spacing: 0) {
        bar
        Spacer(minLength: 0)
        foot
      }
    }
    // Read again while it is open, a save has its pictures under new keys: the one in the same place shows.
    .onChange(of: pictures) { before, now in
      if !now.contains(shown), !now.isEmpty {
        zoomed = false
        shown = now[min(before.firstIndex(of: shown) ?? save.opens, now.count - 1)]
      }
      stay()
    }
    .preferredColorScheme(.dark)
    // Pinched in, a drag pans the picture; whole, it is the system's own way back.
    .interactiveDismissDisabled(zoomed)
    .navigationTransition(.zoom(sourceID: save.id, in: zoom))
    .accessibilityAction(.escape, close)
    .alert(save.question, isPresented: $asking) {
      Button("Cancel", role: .cancel) {}
      Button("Delete", role: .destructive) { act("delete") }
    }
    // The question too stands on the dark picture, where the page's own tint is unreadable by day.
    .tint(accent)
  }

  // What it is, where it has no picture.
  private var face: some View {
    VStack(spacing: 16) {
      Image(systemName: save.symbol).font(.system(size: 44)).foregroundStyle(.secondary)
      Text(save.title).font(.title3.weight(.medium)).multilineTextAlignment(.center).lineLimit(6)
    }
    .padding(32)
    .accessibilityElement(children: .combine)
  }

  // Each page is the whole screen, measured past the safe areas: a page view lays its pages out inside them, which
  // stood every picture left of centre where the Duo keeps its status at one side.
  private var strip: some View {
    GeometryReader { screen in
      ScrollView(.horizontal) {
        LazyHStack(spacing: 0) {
          ForEach(pictures, id: \.self) { picture in
            ZoomablePicture(
              picture: picture, name: save.title, near: abs((pictures.firstIndex(of: picture) ?? 0) - at) < 2,
              zoomed: Binding(get: { picture == shown && zoomed }, set: { if picture == shown { zoomed = $0 } })
            )
            .frame(width: screen.size.width, height: screen.size.height)
            .accessibilityHidden(picture != shown)
          }
        }
        .scrollTargetLayout()
      }
      .scrollTargetBehavior(.paging)
      .scrollPosition($place)
      .scrollIndicators(.hidden)
      // A zoomed picture pans under the finger; the strip waits until it is whole again.
      .scrollDisabled(zoomed)
      .onScrollPhaseChange { before, phase, context in
        if before == .idle || phase == .interacting { turning = true }
        guard phase == .idle else { return }
        let page = context.geometry.containerSize.width
        let at = page > 0 ? Int((context.geometry.contentOffset.x / page).rounded()) : -1
        guard turning, page == screen.size.width, pictures.indices.contains(at) else { return stay() }
        turning = false
        show(pictures[at])
      }
      // A page of another size fits its picture whole again.
      .onChange(of: screen.size) {
        zoomed = false
        stay()
      }
    }
  }

  private func show(_ key: String) {
    guard key != shown else { return }
    zoomed = false
    shown = key
    AccessibilityNotification.PageScrolled("Picture \(at + 1) of \(pictures.count)").post()
  }

  // VoiceOver's own way to the picture beside.
  private func turn(by step: Int) {
    guard pictures.indices.contains(at + step) else { return }
    show(pictures[at + step])
    stay()
  }

  private func stay() {
    turning = false
    place.scrollTo(id: shown)
  }

  // Where it stands, as `2 of 4`, and ✕ along the top, both on Liquid Glass over the picture.
  private var bar: some View {
    HStack {
      if pictures.count > 1 {
        Text("\(at + 1) of \(pictures.count)")
          .font(.subheadline.monospacedDigit())
          .foregroundStyle(.white)
          .padding(.horizontal, 12)
          .padding(.vertical, 6)
          .glassEffect(.regular, in: .capsule)
          .accessibilityLabel("Picture")
          .accessibilityValue("\(at + 1) of \(pictures.count)")
          .accessibilityAdjustableAction { turn(by: $0 == .increment ? 1 : -1) }
      }
      Spacer()
      Button(action: close) { round("xmark") }
        .accessibilityLabel("Close")
    }
    .buttonStyle(.glass)
    .buttonBorderShape(.circle)
    .tint(.white)
    .padding(.horizontal, 16)
    .padding(.top, 8)
  }

  private func round(_ symbol: String) -> some View {
    // Any larger and it leaves its circle.
    Image(systemName: symbol).font(.body.weight(.semibold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 34, height: 34)
  }

  private var foot: some View {
    VStack(spacing: 12) {
      if let reason = save.reason {
        Text(reason)
          .font(.subheadline.weight(.medium))
          .foregroundStyle(.white)
          .padding(.horizontal, 14).padding(.vertical, 8)
          .glassEffect(.regular, in: .rect(cornerRadius: 18))
      }
      HStack(spacing: 10) {
        if save.retries {
          Button { act("retry") } label: { main { Text("Try again") } }
            .buttonStyle(.glassProminent)
            .disabled(save.waits)
        }
        if let link = save.link.flatMap(URL.init(string:)) {
          if save.retries {
            Link(destination: link) { round("arrow.up.right") }
              .buttonStyle(.glass).buttonBorderShape(.circle).tint(.white)
              .accessibilityLabel("Open post")
          } else {
            Link(destination: link) { main { Label("Open post", systemImage: "arrow.up.right") } }
              .buttonStyle(.glassProminent)
          }
        }
        if save.deletes {
          Button { asking = true } label: { round("trash") }
            .buttonStyle(.glass).buttonBorderShape(.circle).tint(.white)
            .disabled(save.waits)
            .accessibilityLabel("Delete")
        }
      }
    }
    .frame(maxWidth: sideways ? 320 : 420)
    .padding(.horizontal, 16)
    .padding(.bottom, 12)
    // Sideways the picture leaves room at its sides, so the buttons keep within it, on its own middle.
    .frame(maxWidth: .infinity)
    .ignoresSafeArea(.container, edges: sideways ? .horizontal : [])
  }

  // The one thing to do first, as wide as the foot leaves it.
  private func main(@ViewBuilder _ words: () -> some View) -> some View {
    words().font(.headline).foregroundStyle(.black).frame(maxWidth: .infinity, minHeight: 34)
  }
}

// One picture, fitted whole, that a pinch or double tap zooms and a drag then pans: the rendition its tile
// drew shows at once, then the viewer's sharper one takes its place.
private struct ZoomablePicture: View {
  let picture: String
  let name: String
  // The page shown and those beside it hold their pictures; one further off lets go of its own.
  let near: Bool
  @Binding var zoomed: Bool
  @State private var missing = false

  var body: some View {
    ZoomScroll(picture: picture, name: name, near: near, zoomed: $zoomed, missing: $missing)
      // Come back to, it is asked for afresh.
      .onChange(of: near) { missing = false }
      .overlay {
        if missing { Text("Picture unavailable").foregroundStyle(.white.opacity(0.7)).accessibilityHidden(true) }
      }
  }
}

private struct ZoomScroll: UIViewRepresentable {
  let picture: String
  let name: String
  let near: Bool
  @Binding var zoomed: Bool
  @Binding var missing: Bool

  func makeCoordinator() -> Coordinator {
    Coordinator(zoomed: $zoomed, missing: $missing)
  }

  func makeUIView(context: Context) -> UIScrollView {
    let scroll = PictureScroll()
    // Each change of the page's size, as the phone folds or turns, fits the picture again.
    scroll.laidOut = { [weak coordinator = context.coordinator] scroll in coordinator?.layout(scroll) }
    scroll.delegate = context.coordinator
    scroll.minimumZoomScale = 1
    scroll.maximumZoomScale = 4
    scroll.bouncesZoom = true
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.backgroundColor = .clear
    let image = UIImageView()
    image.contentMode = .scaleAspectFit
    image.isAccessibilityElement = true
    image.accessibilityTraits = .image
    scroll.addSubview(image)
    context.coordinator.image = image
    let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.toggle(_:)))
    doubleTap.numberOfTapsRequired = 2
    scroll.addGestureRecognizer(doubleTap)
    return scroll
  }

  func updateUIView(_ scroll: UIScrollView, context: Context) {
    let coordinator = context.coordinator
    coordinator.zoomed = $zoomed
    coordinator.missing = $missing
    coordinator.image?.accessibilityLabel = missing ? "\(name), picture unavailable" : name
    coordinator.show(near ? picture : nil, in: scroll)
    // A page turned away from is shown whole again.
    if !zoomed, scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
  }

  final class Coordinator: NSObject, UIScrollViewDelegate {
    var zoomed: Binding<Bool>
    var missing: Binding<Bool>
    weak var image: UIImageView?
    private var picture: String?
    private var fitted = CGSize.zero
    private var task: Task<Void, Never>?

    init(zoomed: Binding<Bool>, missing: Binding<Bool>) {
      self.zoomed = zoomed
      self.missing = missing
    }

    deinit { task?.cancel() }

    func show(_ picture: String?, in scroll: UIScrollView) {
      layout(scroll)
      guard picture != self.picture else { return }
      self.picture = picture
      task?.cancel()
      image?.image = picture.flatMap(Thumbnails.kept)
      guard let picture else { return }
      task = Task { @MainActor [weak self, weak scroll] in
        for tries in 0... {
          // One missing is asked for again for as long as it is on screen.
          try? await Task.sleep(for: .seconds(tries < 3 ? [0, 2, 10][tries] : 30))
          if Task.isCancelled { return }
          let found = await Thumbnails.image(key: picture, pixels: Thumbnails.viewer)
          guard let self, !Task.isCancelled else { return }
          if let found {
            self.image?.image = found
            if let scroll { self.layout(scroll) }
          }
          self.missing.wrappedValue = self.image?.image == nil
          if found != nil { return }
        }
      }
    }

    // The picture fills the page, fitted; zoomed, it stays centred while smaller than the page.
    func layout(_ scroll: UIScrollView) {
      guard let image, scroll.bounds.size != .zero else { return }
      if scroll.bounds.size != fitted, scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
      if scroll.zoomScale == 1, scroll.bounds.size != fitted || image.frame.size != scroll.bounds.size {
        fitted = scroll.bounds.size
        image.frame = CGRect(origin: .zero, size: scroll.bounds.size)
        scroll.contentSize = scroll.bounds.size
      }
      center(scroll)
    }

    private func center(_ scroll: UIScrollView) {
      guard let image else { return }
      let horizontal = max((scroll.bounds.width - image.frame.width) / 2, 0)
      let vertical = max((scroll.bounds.height - image.frame.height) / 2, 0)
      scroll.contentInset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

    func scrollViewDidZoom(_ scroll: UIScrollView) {
      center(scroll)
      let now = scroll.zoomScale > 1.01
      if zoomed.wrappedValue != now { zoomed.wrappedValue = now }
    }

    // A double tap zooms to where it landed, or back to the whole picture.
    @objc func toggle(_ gesture: UITapGestureRecognizer) {
      guard let scroll = gesture.view as? UIScrollView, let image else { return }
      if scroll.zoomScale > 1 {
        scroll.setZoomScale(1, animated: true)
        return
      }
      let point = gesture.location(in: image)
      let scale: CGFloat = 2.5
      let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
      scroll.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
    }
  }
}

// A page's scroll view that says when it is laid out, so its picture fits a page that only now has its size.
private final class PictureScroll: UIScrollView {
  var laidOut: ((UIScrollView) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    laidOut?(self)
  }
}
