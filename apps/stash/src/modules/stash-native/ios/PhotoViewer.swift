import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// A note's pictures over everything, as Photos shows them: one at a time on black, a swipe turning to the next, a pinch or
// double tap zooming in, and ✕ or a swipe down closing it back into the picture it grew out of.
struct PhotoViewer: View {
  let pictures: [NotePicture]
  let zoom: Namespace.ID
  let close: () -> Void
  // The key of the picture shown. Only a swipe that settles changes it; when the phone folds or turns, or the note gains or
  // loses another picture, the strip goes back to it.
  @State private var shown: String
  @State private var place: ScrollPosition
  // Whether the swipe under way may still turn the page: one the fold or a changed list cut short may not.
  @State private var turning = false
  @State private var zoomed = false

  init(pictures: [NotePicture], opened: String, zoom: Namespace.ID, close: @escaping () -> Void) {
    self.pictures = pictures
    self.zoom = zoom
    self.close = close
    _shown = State(initialValue: opened)
    _place = State(initialValue: ScrollPosition(id: opened))
  }

  private var at: Int { pictures.firstIndex { $0.key == shown } ?? 0 }

  var body: some View {
    ZStack(alignment: .top) {
      Color.black.ignoresSafeArea()
      // Each page is the whole screen, measured past the safe areas: a page view lays its pages out inside them, which
      // stood every picture left of centre where the Duo keeps its status at one side.
      GeometryReader { screen in
        ScrollView(.horizontal) {
          LazyHStack(spacing: 0) {
            ForEach(pictures) { picture in
              ZoomablePicture(
                picture: picture, near: abs((pictures.firstIndex(of: picture) ?? 0) - at) < 2,
                zoomed: Binding(get: { picture.key == shown && zoomed }, set: { if picture.key == shown { zoomed = $0 } })
              )
              .frame(width: screen.size.width, height: screen.size.height)
              .accessibilityHidden(picture.key != shown)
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
          show(pictures[at].key)
        }
        // A page of another size fits its picture whole again.
        .onChange(of: screen.size) {
          zoomed = false
          stay()
        }
        .onChange(of: pictures.map(\.key)) { stay() }
      }
      .ignoresSafeArea()
      bar
    }
    .preferredColorScheme(.dark)
    // Pinched in, a drag pans the picture; whole, it is the system's own way back.
    .interactiveDismissDisabled(zoomed)
    .navigationTransition(.zoom(sourceID: shown, in: zoom))
    .accessibilityAction(.escape, close)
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
    show(pictures[at + step].key)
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
      Button(action: close) {
        Image(systemName: "xmark")
          .font(.body.weight(.semibold))
          .frame(width: 32, height: 32)
      }
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
      .tint(.white)
      .accessibilityLabel("Close")
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
  }
}

// One picture, fitted whole, that a pinch or double tap zooms and a drag then pans: the rendition the page
// drew shows at once, then the viewer's sharper one takes its place.
private struct ZoomablePicture: View {
  let picture: NotePicture
  // The page shown and those beside it hold their pictures; one further off lets go of its own.
  let near: Bool
  @Binding var zoomed: Bool
  @State private var missing = false

  var body: some View {
    ZoomScroll(picture: picture, near: near, zoomed: $zoomed, missing: $missing)
      .overlay {
        // Its words, as the note says them, until it can load.
        if missing {
          Text(picture.alt.isEmpty ? "Picture unavailable" : picture.alt)
            .font(.body)
            .foregroundStyle(.white.opacity(0.7))
            .multilineTextAlignment(.center)
            .padding(32)
            .accessibilityHidden(true)
        }
      }
  }
}

private struct ZoomScroll: UIViewRepresentable {
  let picture: NotePicture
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
    coordinator.image?.accessibilityLabel = picture.alt.isEmpty ? "Picture" : picture.alt
    coordinator.show(near ? picture : nil, in: scroll)
    // A page turned away from is shown whole again.
    if !zoomed, scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
  }

  final class Coordinator: NSObject, UIScrollViewDelegate {
    var zoomed: Binding<Bool>
    var missing: Binding<Bool>
    weak var image: UIImageView?
    private var picture: NotePicture?
    private var fitted = CGSize.zero
    private var task: Task<Void, Never>?

    init(zoomed: Binding<Bool>, missing: Binding<Bool>) {
      self.zoomed = zoomed
      self.missing = missing
    }

    deinit { task?.cancel() }

    func show(_ picture: NotePicture?, in scroll: UIScrollView) {
      layout(scroll)
      guard picture?.key != self.picture?.key else { return }
      self.picture = picture
      task?.cancel()
      // The page's own rendition shows until the sharper one is here.
      image?.image = picture.flatMap { PictureLoad.kept($0.key) }
      guard let picture else { return }
      task = Task { @MainActor [weak self, weak scroll] in
        for tries in 0... {
          try? await Task.sleep(for: .seconds(NotePicture.wait(after: tries)))
          if Task.isCancelled { return }
          let sharp = await picture.read(pixels: Thumbnails.viewer)
          // The rendition the note draws may be on the device when the sharper one is not.
          let found = if let sharp { sharp } else if self?.image?.image == nil { await picture.read() } else { UIImage?.none }
          guard let self, !Task.isCancelled else { return }
          if let found {
            self.image?.image = found
            if let scroll { self.layout(scroll) }
          }
          self.missing.wrappedValue = self.image?.image == nil
          if sharp != nil { return }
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
