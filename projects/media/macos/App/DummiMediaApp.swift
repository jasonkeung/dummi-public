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
    @Published private(set) var cloudUploadState: DaemonStatus.UploadState = .idle
    @Published private(set) var backgroundUploads: BackgroundUploads?
    @Published private(set) var clearOperations: [ClearOperation] = []
    @Published private(set) var clearConfirmations: Set<String> = []
    @Published private(set) var cloudConnected = false
    @Published private(set) var cloudSetupNotice: String?
    @Published private(set) var legacyCount = 0
    @Published private(set) var legacyKeychain = false
    @Published private(set) var settings: ConnectionSettings
    @Published var selectedCamera: String?
    @Published var notice: String?
    private var client: DaemonClient?
    private var poll: Task<Void, Never>?
    private var initialCloudSetup: Task<Void, Never>?
    private var initialConfigure: Task<Void, Error>?
    private var statusRevision = 0
    private var notifications: MountNotifications?
    private let validation: String?

    init() {
        validation = ProcessInfo.processInfo.environment["DUMMI_MEDIA_VALIDATION_VOLUME"]
        if validation == nil, let data = UserDefaults.standard.data(forKey: "DummiMediaSettings"),
           let restored = try? JSONDecoder().decode(ConnectionSettings.self, from: data) {
            let defaults = ConnectionSettings.defaults
            settings = ConnectionSettings(
                url: (try? WebOrigin.api(restored.url))?.description ?? defaults.url,
                cap: restored.cap,
                library: (try? WebOrigin.library(restored.library))?.absoluteString ?? defaults.library
            )
        } else if validation != nil {
            settings = ConnectionSettings(url: "", cap: ConnectionSettings.defaults.cap, library: "http://127.0.0.1:8080/media")
        } else {
            settings = .defaults
        }
    }

    private func setUpInitialCloud() async {
        let initial = settings
        async let legacy: Void = loadLegacy()
        let (legacyKeys, token) = await Task.detached { () -> (Bool, Result<String, Error>) in
            let legacyKeys = ["dummi-r2-access-key-id", "dummi-r2-secret-access-key"]
                .contains(where: TokenStore.legacyExists)
            return (legacyKeys, Result { try TokenStore.read(initial.url) })
        }.value
        legacyKeychain = legacyKeys
        if !Task.isCancelled {
            do {
                let value = try token.get()
                let request = Task { try await configure(initial, token: value) }
                initialConfigure = request
                defer { initialConfigure = nil }
                try await request.value
            } catch {
                if !Task.isCancelled { cloudSetupNotice = error.localizedDescription }
            }
        }
        await legacy
    }

    var connectedCameras: [Camera] { cameras.filter { $0.cameraState != .disconnected } }

    var activeCamera: Camera? {
        connectedCameras.first(where: { $0.id == selectedCamera })
            ?? connectedCameras.first(where: { $0.paired && $0.cameraState != .readyToUnplug })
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
                    initialCloudSetup = Task { [weak self] in await self?.setUpInitialCloud() }
                }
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
        statusRevision += 1
        let revision = statusRevision
        do {
            let status = try await availableClient().request("/status", as: DaemonStatus.self)
            guard revision == statusRevision else { return }
            cameras = status.devices
            diagnostics = status.diagnostics
            cloudUploadState = status.cloudUploadState
            backgroundUploads = status.backgroundUploads
            clearOperations = status.clearOperations ?? []
            cloudConnected = status.cloudConnected
        } catch {
            guard revision == statusRevision else { return }
            cameras = []
            cloudUploadState = .idle
            backgroundUploads = nil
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
        guard !isClearBusy(id) else { return }
        guard let camera = cameras.first(where: { $0.connectionId == id }),
              !camera.autoFree,
              camera.paused != true, (camera.verifiedBytes ?? 0) > 0 else {
            throw MediaFailure("There are no backed-up items to clear on this camera.")
        }
        clearConfirmations.insert(id)
        defer { clearConfirmations.remove(id) }
        let alert = NSAlert()
        alert.messageText = "Free up space on \(camera.name)?"
        alert.informativeText = "Only files already verified when clearing starts are eligible. Their contents and cloud backups are checked again before removal."
        alert.addButton(withTitle: "Keep items")
        alert.addButton(withTitle: "Free up space")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertSecondButtonReturn {
            let body = try JSONSerialization.data(withJSONObject: [
                "connectionId": id, "requestId": UUID().uuidString,
            ])
            let operation: ClearOperation
            do {
                operation = try await availableClient().request("/clear", body: body, as: ClearOperation.self)
            } catch {
                await refresh()
                if clearOperations.contains(where: { $0.connectionId == id && $0.state == .running }) { return }
                throw MediaFailure("Could not confirm the clear request. Check camera clearing status before trying again.")
            }
            statusRevision += 1
            if let index = clearOperations.firstIndex(where: { $0.volume == operation.volume }) {
                let latest = clearOperations[index]
                if latest.id != operation.id || (
                    latest.processedItems <= operation.processedItems
                    && (latest.state == .running || operation.state != .running)
                ) {
                    clearOperations[index] = operation
                }
            } else {
                clearOperations.append(operation)
            }
            await refresh()
        }
    }

    func isClearBusy(_ id: String) -> Bool {
        let volume = cameras.first { $0.connectionId == id }?.volume
        return clearConfirmations.contains(id) || clearOperations.contains {
            $0.state == .running && ($0.connectionId == id || $0.volume == volume)
        }
    }

    private func configure(_ settings: ConnectionSettings, token: String) async throws {
        try await post("/configure", ["url": settings.url, "token": token, "cap": settings.cap])
    }

    func saveSettings(url: String, library: String, gigabytes: Int64, token: String?, disconnect: Bool) async {
        do {
            let origin = try WebOrigin.api(url, validating: validation != nil).description
            let libraryURL = try WebOrigin.library(library).absoluteString
            guard (1...10_000).contains(gigabytes) else { throw MediaFailure("Choose 1 to 10,000 GB.") }
            let updated = ConnectionSettings(url: origin, cap: gigabytes * 1_000_000_000, library: libraryURL)
            // A user's save supersedes the initial Keychain read. If its setup
            // request already started, let it finish before applying the save.
            initialCloudSetup?.cancel()
            if let initialConfigure { _ = await initialConfigure.result }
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
            cloudSetupNotice = nil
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
                Text("No camera connected.")
            }
            ForEach(model.clearOperations) { operation in
                Divider()
                clearProgress(operation)
            }
            if let uploads = model.backgroundUploads, model.cloudUploadState != .idle {
                Divider()
                backgroundProgress(uploads)
            }
            if let notice = model.notice {
                Text(notice).font(.callout).foregroundStyle(.secondary)
            }
            if let notice = model.cloudSetupNotice {
                Text("Drive setup: \(notice)").font(.callout).foregroundStyle(.secondary)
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
        switch camera.cameraState {
        case .readyToUnplug:
            Label("Ready to unplug", systemImage: "checkmark.circle.fill")
                .foregroundStyle(Color(red: 0.32, green: 0.43, blue: 0.23))
            Text("Files already copied to this Mac can finish uploading without the camera.").foregroundStyle(.secondary)
        case .preparingUnplug:
            Text("Preparing to unplug…")
        case .unpaired:
            Text("\(camera.name) connected.")
            Text("Pair it in Settings to start backing up.").foregroundStyle(.secondary)
        case .copying:
            Text("Copying from \(camera.name)…")
        case .waitingForSpace:
            Text("Waiting for space on this Mac")
        case .clearing:
            Text("Freeing up space on \(camera.name)…")
        case .backedUp:
            let total = camera.totalItems ?? 0
            if total == 0 {
                Text("No new files to copy from \(camera.name).")
            } else if (camera.completedItems ?? 0) >= total {
                Text("\(camera.name) is backed up.")
            } else {
                Text("Finished copying supported files from \(camera.name).")
            }
        case .paused:
            Text("\(camera.name) is paused.")
            if !model.cloudConnected {
                Text("Add a Drive connection token in Settings to resume backups.")
                    .foregroundStyle(.secondary)
            }
        case .disconnected:
            Text("No camera connected.")
        }
        if let id = camera.connectionId, ![.disconnected, .unpaired, .readyToUnplug, .preparingUnplug].contains(camera.cameraState) {
            if let count = camera.leftItems, count > 0 {
                Text(count == 1 ? "1 item left on camera." : "\(count) items left on camera.")
                    .foregroundStyle(.secondary)
            }
            if let notice = camera.notice, camera.cameraState != .waitingForSpace {
                Text(notice).font(.callout).foregroundStyle(.secondary)
            }
            Button("Prepare to unplug") { model.action { try await model.unplug(id) } }
            if !camera.autoFree, let bytes = camera.verifiedBytes, bytes > 0,
               !model.isClearBusy(id), camera.cameraState != .paused {
                Button("Free up \(size(bytes)) on camera") { model.action { try await model.clear(id) } }
            }
        }
    }

    private func clearProgress(_ operation: ClearOperation) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            switch operation.state {
            case .running:
                if model.activeCamera?.cameraState != .clearing || model.activeCamera?.volume != operation.volume {
                    Text("Freeing up space on \(operation.cameraName)…").font(.subheadline.weight(.semibold))
                }
                ProgressView(value: Double(operation.processedItems), total: Double(max(1, operation.targetItems)))
                Text("Prepare to unplug stops further removals and waits for the current check.")
            case .completed:
                Text("Clearing complete · \(operation.cameraName)").font(.subheadline.weight(.semibold))
            case .stopped:
                Text("Clearing stopped · \(operation.cameraName)").font(.subheadline.weight(.semibold))
            case .attention:
                Text("Clearing needs attention · \(operation.cameraName)").font(.subheadline.weight(.semibold))
            }
            Text("\(operation.processedItems) of \(operation.targetItems) processed · \(size(operation.processedBytes)) of \(size(operation.targetBytes))")
            Text("\(itemCount(operation.removedItems)) removed · \(size(operation.removedBytes))")
            if operation.skippedItems > 0 {
                Text("\(itemCount(operation.skippedItems)) skipped · \(size(operation.skippedBytes))")
            }
        }
        .font(.callout)
        .foregroundStyle(.secondary)
    }

    private func backgroundProgress(_ uploads: BackgroundUploads) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            switch model.cloudUploadState {
            case .idle: EmptyView()
            case .uploading: Text("Uploading to cloud").font(.subheadline.weight(.semibold))
            case .retrying: Text("Waiting to retry uploads").font(.subheadline.weight(.semibold))
            case .needsConnection: Text("Add a connection token in Settings").font(.subheadline.weight(.semibold))
            }
            Text("\(itemCount(uploads.pendingItems)) · \(size(uploads.pendingBytes)) left")
            if uploads.pendingItemsForCurrentConnection > 0 && uploads.pendingItemsForCurrentConnection < uploads.pendingItems {
                Text("Some files need a matching Drive connection.")
            }
        }
        .font(.callout)
        .foregroundStyle(.secondary)
    }

    private func itemCount(_ count: Int) -> String {
        count == 1 ? "1 item" : "\(count.formatted()) items"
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
                if let notice = model.cloudSetupNotice {
                    Text("Drive setup: \(notice)").foregroundStyle(.secondary)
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
