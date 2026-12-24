import SwiftUI
import UIKit

// Where the reader last was on a page of two lists, such as a page's own and the one beside it. A fold can move a row from one to the other, which then opens at it.
@MainActor
final class SharedPlace {
  fileprivate var row: RowPlaces.Row?
  fileprivate var fraction: CGFloat = 0
  // The list it was read in, or that opened at it since.
  fileprivate weak var owner: ReadingPosition?
}

extension EnvironmentValues {
  // The page's own; none in a list that stands alone.
  @Entry var sharedPlace: SharedPlace? = nil
}

// A list's reading place across a fold: a rebuilt List can restore the same row even when the new width changes every preceding row's height.
@MainActor
final class ReadingPosition {
  // The row at the top of what the reader sees, and how far into it the line under the bar falls.
  typealias Place = (index: IndexPath, fraction: CGFloat, row: RowPlaces.Row?)

  // Where a list that knows its rows has each one, so a place holds its row when a fold gives a grid more columns or shows other sections.
  var rows: RowPlaces?

  // What the page's lists tell each other.
  var shared: SharedPlace?

  private weak var list: UICollectionView?
  private var top: Place?
  // Where the reader last left the list.
  private var read: Place?
  private var observation: NSKeyValueObservation?
  private var sizeObservation: NSKeyValueObservation?
  private static let waitingLimit = 30

  // Sends the list to its top, whatever stands first there, so a fold brings back no earlier place.
  func start(animated: Bool) {
    top = nil
    read = nil
    met = true
    if shared?.owner === self { shared?.row = nil }
    forgotten += 1
    queued += 1
    // Once the rows it shows now are laid out.
    DispatchQueue.main.async { [weak self] in
      self?.queued -= 1
      guard let list = self?.list else { return }
      let near = list.bounds.height - list.adjustedContentInset.top
      if animated, list.contentOffset.y > near {
        // Rows measured on the way up push the list back from its top, so it measures the first ones and glides over the last screen alone.
        for y in [-list.adjustedContentInset.top, near] {
          list.setContentOffset(CGPoint(x: list.contentOffset.x, y: y), animated: false)
          list.layoutIfNeeded()
        }
      }
      self?.gliding = animated
      list.setContentOffset(CGPoint(x: list.contentOffset.x, y: -list.adjustedContentInset.top), animated: animated)
    }
  }

  // Jumps to the top still waiting for the layout.
  private var queued = 0
  // Whether the last animated scroll was the app's own return to the top: a fold makes iOS animate the list too.
  private var gliding = false
  private var returning: Bool { queued > 0 || gliding && list?.isScrollAnimating == true }

  // Counts the jumps to the top, so a restore still on its way gives up.
  private var forgotten = 0

  // A list the reader has not scrolled since its restore keeps the place it was given, so a display too short to reach it, such as the cover at the end of a list, does not move it on the way back.
  func save() {
    // A fold on the way to the top lands there rather than halfway.
    if returning { return start(animated: false) }
    top = read ?? list.flatMap(place(of:))
    waitingTries = 0
    let now = CACurrentMediaTime()
    folded = now
    // The list's next layout goes back to the place; another text size measures the rows anew but brings none.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
      if let self, folded == now, top != nil { restore() }
    }
  }

  // Where the list stands now, however it was scrolled there; just after a fold, where the reader left it. On its way somewhere, such as to the top, it holds none.
  func held() -> Place? {
    guard let list, !returning else { return nil }
    let stands = read?.row.flatMap { rows?.index(of: $0) }
    if CACurrentMediaTime() - folded < 1 { return read.map { (stands ?? $0.index, $0.fraction, $0.row) } }
    if list.isScrollAnimating { return nil }
    // While its line is still on top the same tile is held, or tiles arriving one by one would each push it a place further.
    return place(of: list).map { $0.index == stands ? ($0.index, $0.fraction, read?.row) : $0 }
  }

  // Rows came or went, or a line of words above them: the row that was held stays where it was. A fold's own place comes first.
  func keep(_ place: Place?) {
    guard var place, top == nil, list != nil else { return }
    // A row that went leaves its place to the one now there.
    if let row = place.row, rows?.index(of: row) == nil { place.row = rows?.row(at: place.index) }
    top = place
    waitingTries = 0
    restore()
  }

  // Whether this list's first rows were already looked through for the page's place.
  private var met = false

  // The first rows of a list a fold brings: it opens at the place read in the other one.
  func meet() {
    if met { return }
    met = true
    // It came with the fold, so iOS animating it is not the reader's scrolling either.
    folded = CACurrentMediaTime()
    follow()
  }

  // Goes to the place last read in the page's other list, if its row stands here now.
  func follow() {
    guard let shared, shared.owner !== self, let row = shared.row, let index = rows?.index(of: row) else { return }
    shared.owner = self
    top = (index, shared.fraction, row)
    waitingTries = 0
    if list != nil { restore() }
  }

  // Tells the page's other list where this one is read; at its very top that is its first row.
  private func share() {
    guard let shared else { return }
    shared.owner = self
    shared.row = read == nil ? rows?.row(at: IndexPath(item: 0, section: 0)) : read?.row
    shared.fraction = read?.fraction ?? 0
  }

  // When the display last took another shape.
  private var folded = -CFTimeInterval.infinity

  // A tap on the clock glides to the top, which counts as the reader's own scrolling. iOS animates a folding list there too, for a quarter of a second, which does not.
  private func glided(_ list: UICollectionView) -> Bool {
    list.isScrollAnimating && top == nil && CACurrentMediaTime() - folded > 0.5
      && list.contentOffset.y + list.adjustedContentInset.top <= 1
  }

  // The line under whatever covers the list's top, in the list's own coordinates: the navigation bar's bottom edge or the safe area's top.
  private static func visibleTop(of list: UIScrollView) -> CGFloat {
    let safe = list.contentOffset.y + list.safeAreaInsets.top
    var responder: UIResponder? = list
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    guard let bar = (responder as? UIViewController)?.navigationController?.navigationBar,
      bar.window != nil, !bar.isHidden, bar.alpha > 0 else { return safe }
    return max(safe, bar.convert(CGPoint(x: 0, y: bar.bounds.maxY), to: list).y)
  }

  // Expo builds a List with a ForEach of its own child identities. The id on a nested label is invisible to ScrollViewReader, so use the visible cell.
  private func place(of list: UICollectionView) -> Place? {
    guard list.contentOffset.y + list.adjustedContentInset.top > 1 else { return nil }
    let visible = Self.visibleTop(of: list)
    guard let index = list.indexPathsForVisibleItems.filter({
      (list.layoutAttributesForItem(at: $0)?.frame.maxY ?? 0) > visible
    }).min(), let frame = list.layoutAttributesForItem(at: index)?.frame, frame.height > 0 else { return nil }
    return (index, (visible - frame.minY) / frame.height, rows?.row(at: index))
  }

  // A list mounted with a fold can lay out before its rows arrive; a place waiting for them is tried again on its next layouts, a few times at most.
  private var waitingTries = 0

  func attach(_ view: UICollectionView?) {
    guard let view else { return }
    if view === list {
      if top != nil { restore() }
      return
    }
    list = view
    waitingTries = 0
    // A fold passes through several shapes, and one can bring a new list after the place was already given to the last.
    top = top ?? read
    read = nil
    // Only the reader's own scrolling moves the place; a list folded, torn down or rebuilt moves its offset without being read there.
    observation = view.observe(\.contentOffset) { [weak self] list, _ in
      MainActor.assumeIsolated {
        guard let self, list.isTracking || list.isDecelerating || self.glided(list) else { return }
        // The reader took the list: a place still waiting for its rows gives way.
        self.gliding = false
        self.top = nil
        self.read = self.place(of: list)
        self.share()
      }
    }
    // Rows arriving grow the list: a place waiting for them lands then.
    sizeObservation = view.observe(\.contentSize) { [weak self] list, _ in
      MainActor.assumeIsolated {
        guard let self, self.list === list, self.top != nil else { return }
        self.restore()
      }
    }
    restore()
  }

  private func restore() {
    guard let top, let view = list else { return }
    self.top = nil
    read = top
    let asked = forgotten
    // Read the new cell sizes and bar after layout. Never interrupt a drag or its momentum.
    DispatchQueue.main.async { [weak self, weak view] in
      guard let view, let self, self.list === view, asked == forgotten, !view.isTracking, !view.isDecelerating else { return }
      let index = top.row.flatMap { self.rows?.index(of: $0) } ?? top.index
      guard index.section < view.numberOfSections, index.item < view.numberOfItems(inSection: index.section) else {
        // The rows have not arrived yet: wait for them on the list's next layouts.
        if self.top == nil, self.waitingTries < Self.waitingLimit {
          self.waitingTries += 1
          self.top = top
        }
        return
      }
      // Resolve estimated heights up to the saved cell before reading its frame.
      view.scrollToItem(at: index, at: .top, animated: false)
      view.layoutIfNeeded()
      guard let frame = view.layoutAttributesForItem(at: index)?.frame else { return }
      let inset = view.adjustedContentInset
      let covered = Self.visibleTop(of: view) - view.contentOffset.y
      let offset = frame.minY + frame.height * top.fraction - covered
      let end = view.contentSize.height + inset.bottom - view.bounds.height
      view.contentOffset.y = max(-inset.top, min(offset, end))
    }
  }
}

// Which rows each line of a list holds, by section: one, or a grid's tiles; none on a line the app drew itself.
final class RowPlaces {
  // A row may stand in two sections, such as a note that needs a look and is also found by a search.
  struct Row {
    let section: String
    let id: String
  }

  typealias Section = (id: String, lines: [[String]])

  // Worked out only once a place is asked for, so a change to thousands of rows costs nothing here.
  private lazy var sections = read()
  private let read: () -> [Section]

  init(_ read: @escaping () -> [Section]) { self.read = read }

  func row(at index: IndexPath) -> Row? {
    guard sections.indices.contains(index.section), sections[index.section].lines.indices.contains(index.item) else { return nil }
    let section = sections[index.section]
    return section.lines[index.item].first.map { Row(section: section.id, id: $0) }
  }

  // Where it stands now: in its own section, else wherever else it is.
  func index(of row: Row) -> IndexPath? {
    let found = sections.enumerated().compactMap { at, section in
      section.lines.firstIndex { $0.contains(row.id) }.map { (own: section.id == row.section, index: IndexPath(item: $0, section: at)) }
    }
    return (found.first(where: \.own) ?? found.first)?.index
  }
}

// Hands the list beside it to its reading place whenever it lays out.
struct ListPlace: UIViewRepresentable {
  let position: ReadingPosition
  // Whether a tap at the very top leads to the list's start. Where the list runs up to the edge with the clock beside it, such a tap opens a row, which must not lose the place.
  let leads: Bool

  final class Probe: UIView {
    weak var position: ReadingPosition?
    var leads = true

    // The list this lies behind: two may stand side by side on one page, as siblings of both probes.
    private var list: UICollectionView? {
      let frame = convert(bounds, to: nil)
      var around = superview
      while let view = around {
        let near = Self.lists(in: view).map { (list: $0, shared: Self.shared($0.convert($0.bounds, to: nil), frame)) }
        if let own = near.max(by: { $0.shared < $1.shared }), own.shared > 0.5 { return own.list }
        around = view.superview
      }
      return nil
    }

    private static func lists(in view: UIView) -> [UICollectionView] {
      if let list = view as? UICollectionView { return [list] }
      return view.subviews.flatMap(lists(in:))
    }

    // How much of the two together both cover, from 0 to 1.
    private static func shared(_ one: CGRect, _ other: CGRect) -> CGFloat {
      let both = one.intersection(other)
      guard !both.isNull else { return 0 }
      let area = both.width * both.height
      return area / max(one.width * one.height + other.width * other.height - area, 1)
    }

    override func layoutSubviews() {
      super.layoutSubviews()
      let list = list
      list?.scrollsToTop = leads
      position?.attach(list)
    }
  }

  func makeUIView(context: Context) -> Probe {
    let view = Probe()
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ view: Probe, context: Context) {
    view.position = position
    view.leads = leads
    DispatchQueue.main.async { [weak view] in view?.setNeedsLayout() }
  }
}
