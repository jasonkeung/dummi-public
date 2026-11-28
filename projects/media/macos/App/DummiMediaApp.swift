import AppKit
import SwiftUI

@MainActor
final class MediaModel: ObservableObject {
    private struct Empty: Decodable {}
    private struct Devices: Decodable { let devices: [DriveDevice] }
    private struct Legacy: Decodable { let count: Int }
    @Published private(set) var cameras: [Camera] = []
    @Published private(set) var driveDevices: [DriveDevice] = []
    @Published private(set) var diagnostics: [String] = []
    @Published private(set) var uploadWaiting = false
    @Published private(set) var cloudConnected = false
    @Published private(set) var legacyCount = 0
    @Published private(set) var legacyKeychain = false
    @Published private(set) var settings: ConnectionSettings
    @Published var selectedCamera: String?
    @Published var notice: String?
    private var client: DaemonClient?
    private var poll: Task<Void, Never>?
    private var notifications: MountNotifications?
    private let validation: String?

    init() {
        validation = ProcessInfo.processInfo.environment["DUMMI_MEDIA_VALIDATION_VOLUME"]
        if validation == nil, let data = UserDefaults.standard.data(forKey: "DummiMediaSettings"),
           let restored = try? JSONDecoder().decode(ConnectionSettings.self, from: data),
           (try? WebOrigin.library(restored.library)) != nil {
            settings = restored
        } else if validation != nil {
            settings = ConnectionSettings(url: "", cap: ConnectionSettings.defaults.cap, library: "http://127.0.0.1:8080/drive")
        } else {
            settings = .defaults
        }
    }

    var connectedCameras: [Camera] { cameras.filter { $0.state != "disconnected" } }

    var activeCamera: Camera? {
        connectedCameras.first(where: { $0.id == selectedCamera })
            ?? connectedCameras.first(where: { $0.paired && $0.state != "ready" })
            ?? connectedCameras.first
    }

    var libraryURL: URL { URL(string: settings.library) ?? URL(string: ConnectionSettings.defaults.library)! }
    var isValidating: Bool { validation != nil }

    func start() {
        guard poll == nil else { return }
        let validation = self.validation
        poll = Task { [weak self] in
            do {
                let client = try await Task.detached { try DaemonClient(validation: validation) }.value
                guard let self else { await client.close(); return }
                self.client = client
                if validation == nil {
                    notifications = MountNotifications { [weak self] disk in
                        Task { @MainActor [weak self] in
                            if let disk { try? await self?.post("/disk-disappeared", ["disk": disk]) }
                            else { try? await self?.post("/rescan") }
                        }
                    }
                    legacyKeychain = ["dummi-r2-access-key-id", "dummi-r2-secret-access-key"]
                        .contains(where: TokenStore.legacyExists)
                    let token = try TokenStore.read(settings.url)
                    try await configure(settings, token: token)
                }
                await loadLegacy()
                while !Task.isCancelled {
                    await refresh()
                    try await Task.sleep(for: .seconds(1))
                }
            } catch is CancellationError {
                return
            } catch {
                self?.notice = error.localizedDescription
            }
        }
    }

    private func availableClient() throws -> DaemonClient {
        guard let client else { throw MediaFailure("The camera service is not running.") }
        return client
    }

    private func post(_ path: String, _ fields: [String: Any] = [:]) async throws {
        let data = try JSONSerialization.data(withJSONObject: fields)
        _ = try await availableClient().request(path, body: data, as: Empty.self)
    }

    func refresh() async {
        do {
            let status = try await availableClient().request("/status", as: DaemonStatus.self)
            cameras = status.devices
            diagnostics = status.diagnostics
            uploadWaiting = status.uploadWaiting == true
            cloudConnected = status.cloudConnected
        } catch {
            cameras = []
            notice = "The camera service is not responding. Close and reopen Dummi Media."
        }
    }

    private func loadLegacy() async {
        legacyCount = (try? await availableClient().request("/legacy", as: Legacy.self).count) ?? 0
    }

    func loadDriveDevices() async {
        do {
            driveDevices = try await availableClient().request("/devices", as: Devices.self).devices
        } catch {
            driveDevices = []
            notice = "Drive devices could not be loaded. Check your connection settings."
        }
    }

    func importLegacy() {
        action {
            try await self.post("/import")
            self.legacyCount = 0
            self.notice = "Camera names imported. Choose a Drive device for each camera."
        }
    }

    func pair(_ camera: Camera, to device: String) {
        action { try await self.post("/pair", ["volume": camera.volume, "cloudDevice": device]) }
    }

    func autoFree(_ enabled: Bool, camera: Camera) {
        action { try await self.post("/auto-free", ["volume": camera.volume, "enabled": enabled]) }
    }

    func unplug(_ id: String) async throws {
        try await post("/unplug", ["connectionId": id])
        await refresh()
    }

    func clear(_ id: String) async throws {
        guard let camera = cameras.first(where: { $0.connectionId == id }), (camera.verifiedBytes ?? 0) > 0 else {
            throw MediaFailure("There are no backed-up items to clear on this camera.")
        }
        let alert = NSAlert()
        alert.messageText = "Free up space on \(camera.name)?"
        alert.informativeText = "Only items with a freshly checked backup are removed. Everything else stays on the camera."
        alert.addButton(withTitle: "Keep items")
        alert.addButton(withTitle: "Free up space")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertSecondButtonReturn {
            try await post("/clear", ["connectionId": id])
            await refresh()
        }
    }

    private func configure(_ settings: ConnectionSettings, token: String) async throws {
        try await post("/configure", ["url": settings.url, "token": token, "cap": settings.cap])
    }

    func saveSettings(url: String, library: String, gigabytes: Int64, token: String?, disconnect: Bool) async {
        do {
            let origin = try WebOrigin.api(url).description
            let libraryURL = try WebOrigin.library(library).absoluteString
            guard (1...10_000).contains(gigabytes) else { throw MediaFailure("Choose 1 to 10,000 GB.") }
            let updated = ConnectionSettings(url: origin, cap: gigabytes * 1_000_000_000, library: libraryURL)
            let value: String
            if disconnect { value = "" }
            else if let token { value = token }
            else { value = validation == nil ? try TokenStore.read(origin) : "" }
            try await configure(updated, token: value)
            if validation == nil {
                do {
                    if disconnect || token != nil { try TokenStore.save(value, for: origin) }
                    UserDefaults.standard.set(try JSONEncoder().encode(updated), forKey: "DummiMediaSettings")
                } catch {
                    let prior = (try? TokenStore.read(settings.url)) ?? ""
                    try? await configure(settings, token: prior)
                    throw error
                }
            }
            settings = updated
            notice = nil
            await refresh()
            await loadDriveDevices()
        } catch {
            notice = error.localizedDescription
        }
    }

    func action(_ operation: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                notice = nil
                try await operation()
                await refresh()
            } catch {
                notice = error.localizedDescription
            }
        }
    }
}

@main
@MainActor
struct DummiMediaApp: App {
    @StateObject private var model: MediaModel

    init() {
        let model = MediaModel()
        _model = StateObject(wrappedValue: model)
        model.start()
    }

    var body: some Scene {
        MenuBarExtra("Dummi Media", systemImage: "externaldrive.badge.timemachine") {
            CameraPopover(model: model)
                .onAppear { model.start() }
        }
        .menuBarExtraStyle(.window)

        Window("Dummi Media", id: "library") {
            LibraryView(model: model, url: model.libraryURL)
                .id(model.libraryURL)
                .frame(minWidth: 700, minHeight: 540)
        }
        .defaultSize(width: 1080, height: 760)

        Settings {
            MediaSettings(model: model)
                .frame(width: 520, height: 520)
        }
    }
}

private struct CameraPopover: View {
    @ObservedObject var model: MediaModel
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("DUMMI MEDIA", systemImage: "externaldrive")
                .font(.headline).tracking(-0.2)
            if model.connectedCameras.count > 1 {
                Picker("Camera", selection: Binding(
                    get: { model.activeCamera?.id },
                    set: { model.selectedCamera = $0 }
                )) {
                    ForEach(model.connectedCameras) { camera in
                        Text(camera.name).tag(Optional(camera.id))
                    }
                }
            }
            if let camera = model.activeCamera {
                content(camera)
            } else {
                Text(model.uploadWaiting ? "Backups will resume when connected." : "No camera connected.")
            }
            if let notice = model.notice {
                Text(notice).font(.callout).foregroundStyle(.secondary)
            }
            Divider()
            HStack {
                Button("Open Library") {
                    openWindow(id: "library")
                    NSApp.activate(ignoringOtherApps: true)
                }
                Spacer()
                SettingsLink { Text("Settings") }
                Button("Quit") { NSApp.terminate(nil) }
            }
        }
        .padding(16)
        .frame(width: 350)
    }

    @ViewBuilder
    private func content(_ camera: Camera) -> some View {
        if camera.state == "ready" {
            Label("Ready to unplug", systemImage: "checkmark.circle.fill")
                .foregroundStyle(Color(red: 0.32, green: 0.43, blue: 0.23))
            Text("Any remaining backups continue on this Mac.").foregroundStyle(.secondary)
        } else if !camera.paired || camera.cloudDevice == nil {
            Text("\(camera.name) connected.")
            Text("Pair it in Settings to start backing up.").foregroundStyle(.secondary)
        } else if let id = camera.connectionId {
            Text(title(camera))
            if !model.cloudConnected {
                Text("Add a Drive connection token in Settings to resume backups.")
                    .foregroundStyle(.secondary)
            }
            if let done = camera.completedBytes, let total = camera.totalBytes, total > 0 {
                ProgressView(value: Double(done), total: Double(total))
                Text(progress(camera, done: done, total: total)).font(.callout).foregroundStyle(.secondary)
            }
            if let count = camera.leftItems, count > 0 {
                Text(count == 1 ? "1 item left on camera." : "\(count) items left on camera.")
                    .foregroundStyle(.secondary)
            }
            if let notice = camera.notice {
                Text(notice).font(.callout).foregroundStyle(.secondary)
            }
            Button("Prepare to unplug") { model.action { try await model.unplug(id) } }
                .disabled(camera.state == "preparing")
            if let bytes = camera.verifiedBytes, bytes > 0 {
                Button("Free up \(size(bytes)) on camera") { model.action { try await model.clear(id) } }
            }
        }
    }

    private func title(_ camera: Camera) -> String {
        if camera.state == "preparing" { return "Preparing \(camera.name) to unplug…" }
        if camera.paused == true { return "\(camera.name) is paused." }
        if camera.state == "backing-up" { return "Backing up \(camera.name)" }
        if (camera.completedItems ?? 0) > 0 { return "\(camera.name) is backed up." }
        return "\(camera.name) connected."
    }

    private func progress(_ camera: Camera, done: Int64, total: Int64) -> String {
        let eta = camera.etaSeconds.map { " • ~\(max(1, $0 / 60)) min left" } ?? ""
        return "\(camera.completedItems ?? 0) of \(camera.totalItems ?? 0) items • \(size(done)) of \(size(total))\(eta)"
    }

    private func size(_ bytes: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: bytes, countStyle: .decimal)
    }
}

private struct MediaSettings: View {
    @ObservedObject var model: MediaModel
    @State private var url = ""
    @State private var library = ""
    @State private var gigabytes: Int64 = 100
    @State private var token = ""
    @State private var saving = false
    @State private var diagnosticsOpen = false
    @State private var initialized = false

    var body: some View {
        Form {
            Section("Connection") {
                TextField("API URL", text: $url)
                SecureField("New connection token", text: $token)
                TextField("Library URL", text: $library)
                TextField("Staging limit in GB", value: $gigabytes, format: .number)
                HStack {
                    Button("Save") { save() }.disabled(saving)
                    Button("Remove connection token") { save(disconnect: true) }.disabled(saving)
                }
            }
            Section("Cameras") {
                if model.cameras.isEmpty {
                    Text("Connect a camera to pair it.").foregroundStyle(.secondary)
                }
                ForEach(model.cameras) { camera in
                    LabeledContent(camera.name) {
                        VStack(alignment: .trailing, spacing: 6) {
                            Menu(camera.cloudDevice == nil ? "Choose Drive device" : "Change Drive device") {
                                ForEach(model.driveDevices) { device in
                                    Button(device.name) { model.pair(camera, to: device.id) }
                                }
                            }
                            .disabled(model.driveDevices.isEmpty)
                            if camera.cloudDevice != nil {
                                Toggle("Free up space automatically", isOn: Binding(
                                    get: { model.cameras.first(where: { $0.id == camera.id })?.autoFree ?? false },
                                    set: { model.autoFree($0, camera: camera) }
                                ))
                            }
                        }
                    }
                }
                Button("Refresh Drive devices") { Task { await model.loadDriveDevices() } }
                if model.legacyCount > 0 {
                    Button("Import existing camera pairings") { model.importLegacy() }
                }
                if model.legacyKeychain {
                    Text("Existing archive keys stay in Keychain. Use a Drive connection token here.")
                        .foregroundStyle(.secondary)
                }
            }
            Section {
                DisclosureGroup("Diagnostics", isExpanded: $diagnosticsOpen) {
                    if model.diagnostics.isEmpty { Text("No recent events.") }
                    ForEach(Array(model.diagnostics.enumerated()), id: \.offset) { entry in
                        Text(entry.element).font(.caption)
                    }
                }
                if let notice = model.notice { Text(notice).foregroundStyle(.secondary) }
            }
        }
        .formStyle(.grouped)
        .task {
            if !initialized {
                url = model.settings.url
                library = model.settings.library
                gigabytes = model.settings.cap / 1_000_000_000
                initialized = true
            }
            await model.loadDriveDevices()
        }
    }

    private func save(disconnect: Bool = false) {
        saving = true
        Task {
            await model.saveSettings(
                url: url, library: library, gigabytes: gigabytes,
                token: token.isEmpty ? nil : token, disconnect: disconnect
            )
            token = ""
            saving = false
        }
    }
}
