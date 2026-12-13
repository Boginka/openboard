import AppKit
import SwiftUI

/// What SwiftUI's Settings window can't be told: that it resizes, and that its sidebar's panes start
/// a little below the search field. The search field is the sidebar list's first row, as tall as the
/// others, and the sidebar won't make a spacer row shorter, so SwiftUI padding can't part them. This
/// moves the rows down by `gap` inside the visible area (the clip view's top inset; the scroll view's
/// own inset, under the title bar, stays AppKit's) and the search field back up by `gap` inside its
/// row, into that space, each time AppKit lays the row out again.
struct SettingsWindowSetup: NSViewRepresentable {
    static let gap: CGFloat = 8

    final class Probe: NSView {
        // Read in deinit, which isn't on the main actor; only the main actor writes it.
        nonisolated(unsafe) private var rowChanges: [NSObjectProtocol] = []
        private var isPadded = false

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            window?.styleMask.insert(.resizable)
            // The sidebar list is built in the same pass; look for it once it's in the window.
            DispatchQueue.main.async { [weak self] in self?.padSidebar() }
        }

        deinit {
            rowChanges.forEach(NotificationCenter.default.removeObserver)
        }

        private func padSidebar() {
            guard !isPadded,
                  let split = window?.contentView.flatMap(Self.splitView(in:)),
                  let sidebar = split.arrangedSubviews.first,
                  let table = Self.table(in: sidebar),
                  let scroll = table.enclosingScrollView
            else { return }
            isPadded = true
            scroll.contentView.automaticallyAdjustsContentInsets = false
            scroll.contentView.contentInsets = NSEdgeInsets(top: SettingsWindowSetup.gap, left: 0, bottom: 0, right: 0)
            // The lifted search field draws above its row, into the inset.
            scroll.contentView.clipsToBounds = false
            table.clipsToBounds = false
            scroll.reflectScrolledClipView(scroll.contentView)
            liftSearch(in: table)
        }

        /// Moves the search row's content up by `gap`, and again whenever the row is laid out.
        private func liftSearch(in table: NSTableView) {
            guard table.numberOfRows > 0, let row = table.rowView(atRow: 0, makeIfNecessary: false),
                  String(describing: type(of: row)).contains("Search")
            else { return }
            row.clipsToBounds = false
            let lift = row.isFlipped ? SettingsWindowSetup.gap : -SettingsWindowSetup.gap
            if row.bounds.origin.y != lift { row.setBoundsOrigin(NSPoint(x: row.bounds.origin.x, y: lift)) }
            guard rowChanges.isEmpty else { return }
            row.postsFrameChangedNotifications = true
            row.postsBoundsChangedNotifications = true
            for name in [NSView.frameDidChangeNotification, NSView.boundsDidChangeNotification] {
                rowChanges.append(NotificationCenter.default.addObserver(forName: name, object: row, queue: .main) {
                    [weak self, weak table] _ in
                    MainActor.assumeIsolated { if let table { self?.liftSearch(in: table) } }
                })
            }
        }

        private static func splitView(in view: NSView) -> NSSplitView? {
            if let split = view as? NSSplitView { return split }
            return view.subviews.lazy.compactMap(splitView(in:)).first
        }

        private static func table(in view: NSView) -> NSTableView? {
            if let table = view as? NSTableView { return table }
            return view.subviews.lazy.compactMap(table(in:)).first
        }
    }

    func makeNSView(context: Context) -> NSView {
        Probe()
    }

    func updateNSView(_ view: NSView, context: Context) {}
}
