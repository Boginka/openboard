import AppKit
import OpenBoardCore
import SwiftUI

/// What a connector asks for, before it's added: who made it and every permission, new ones marked.
struct AddConnectorSheet: View {
    let pending: PendingConnector
    let add: () -> Void
    let cancel: () -> Void

    private var proposal: ConnectorProposal { pending.proposal }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Image(systemName: "puzzlepiece.extension")
                    .font(.system(size: 28))
                    .foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(proposal.installedVersion == nil ? "Add \(proposal.name)?" : "Update \(proposal.name)?")
                        .font(.headline)
                    Text(byline)
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
            }
            Text(proposal.installedVersion == nil ? "It will be able to:" : "It keeps its settings. It will be able to:")
                .font(.callout)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(proposal.permissions, id: \.name) { permission in
                    HStack(spacing: 8) {
                        Image(systemName: permission.isNew ? "plus.circle.fill" : "checkmark.circle")
                            .foregroundStyle(permission.isNew ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                        Text(permission.means)
                        if permission.isNew && proposal.installedVersion != nil {
                            Text("New")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tint)
                        }
                    }
                }
            }
            Text("It runs as a program on this Mac, as you. Add connectors only from people you trust.")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack {
                Spacer()
                Button("Cancel", role: .cancel, action: cancel)
                    .keyboardShortcut(.cancelAction)
                Button(proposal.installedVersion == nil ? "Add Connector" : "Update", action: add)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 420)
    }

    private var byline: String {
        var parts = ["Version \(proposal.version)"]
        if let installed = proposal.installedVersion { parts[0] = "Version \(installed) → \(proposal.version)" }
        if !proposal.author.isEmpty { parts.append("by \(proposal.author)") }
        return parts.joined(separator: " ")
    }
}

/// How often a scheduled connector runs: its own pace, or slower.
struct EveryPicker: View {
    let model: AppModel
    let connector: ConnectorInfo

    private static let paces = ["1m", "5m", "15m", "30m", "1h", "6h", "1d"]

    private var choices: [String] {
        let fastest = seconds(connector.fastest) ?? 60
        return Self.paces.filter { (seconds($0) ?? 0) >= fastest }
    }

    var body: some View {
        Picker("How often", selection: Binding(
            get: { connector.every },
            set: { model.setConnectorEvery(connector, $0 == connector.fastest ? nil : $0) }
        )) {
            ForEach(Array(Set(choices + [connector.every, connector.fastest]).filter { !$0.isEmpty })
                .sorted { (seconds($0) ?? 0) < (seconds($1) ?? 0) }, id: \.self) { pace in
                Text(title(pace)).tag(pace)
            }
        }
    }

    private func title(_ pace: String) -> String {
        guard let value = seconds(pace) else { return pace }
        switch value {
        case ..<3600: return value == 60 ? "Every minute" : "Every \(value / 60) minutes"
        case ..<86400: return value == 3600 ? "Every hour" : "Every \(value / 3600) hours"
        default: return value == 86400 ? "Every day" : "Every \(value / 86400) days"
        }
    }

    private func seconds(_ pace: String) -> Int? {
        guard let unit = pace.last, let number = Int(pace.dropLast()) else { return nil }
        switch unit {
        case "s": return number
        case "m": return number * 60
        case "h": return number * 3600
        case "d": return number * 86400
        default: return nil
        }
    }
}

struct ConnectorLogSheet: View {
    let name: String
    let text: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                Text(text.isEmpty ? "Nothing logged yet." : text)
                    .font(.system(.caption, design: .monospaced))
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
            }
            .defaultScrollAnchor(.bottom)
            Divider()
            HStack {
                Text("\(name) log")
                    .foregroundStyle(.secondary)
                Spacer()
                Button("Copy") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                }
                Button("Done") { dismiss() }
                    .keyboardShortcut(.defaultAction)
            }
            .padding(12)
        }
        .frame(width: 640, height: 420)
    }
}
