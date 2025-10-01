import GObject from 'gi://GObject';
import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const CONFIG_PATH = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'sshuttle-selector', 'config.yaml']);

// Parse simple YAML (tunnels list only)
function parseYAML(content) {
    const tunnels = [];
    const lines = content.split('\n');
    let currentTunnel = null;

    for (const line of lines) {
        const trimmed = line.trim();

        if (trimmed.startsWith('- name:')) {
            if (currentTunnel) tunnels.push(currentTunnel);
            currentTunnel = {
                name: trimmed.match(/name:\s*"?([^"]+)"?/)[1],
            };
        } else if (currentTunnel) {
            if (trimmed.startsWith('host:')) {
                currentTunnel.host = trimmed.match(/host:\s*"?([^"]+)"?/)[1];
            } else if (trimmed.startsWith('user:')) {
                currentTunnel.user = trimmed.match(/user:\s*"?([^"]+)"?/)[1];
            } else if (trimmed.startsWith('subnets:')) {
                currentTunnel.subnets = trimmed.match(/subnets:\s*"?([^"]+)"?/)[1];
            } else if (trimmed.startsWith('extra_args:')) {
                currentTunnel.extra_args = trimmed.match(/extra_args:\s*"?([^"]+)"?/)[1];
            }
        }
    }

    if (currentTunnel) tunnels.push(currentTunnel);
    return {tunnels};
}

// Load tunnels from config
function loadTunnels() {
    try {
        const file = Gio.File.new_for_path(CONFIG_PATH);
        const [success, contents] = file.load_contents(null);

        if (!success) return [];

        const text = new TextDecoder().decode(contents);
        const config = parseYAML(text);
        return config.tunnels || [];
    } catch (e) {
        logError(e, 'Failed to load tunnels');
        return [];
    }
}

// Get active tunnel PID
function getActiveTunnel() {
    try {
        const [success, stdout] = GLib.spawn_command_line_sync('ps aux');
        if (!success) return null;

        const output = new TextDecoder().decode(stdout);
        const lines = output.split('\n');

        for (const line of lines) {
            if (line.includes('sshuttle') && line.includes('-r ') && !line.includes('grep')) {
                const parts = line.trim().split(/\s+/);
                const pid = parts[1];

                // Extract destination from command
                const match = line.match(/-r\s+(\S+@\S+)/);
                const destination = match ? match[1] : 'Unknown';

                return {pid, destination};
            }
        }
    } catch (e) {
        logError(e, 'Failed to check active tunnel');
    }

    return null;
}

// Kill tunnel by PID
function killTunnel(pid) {
    try {
        GLib.spawn_command_line_async(`kill ${pid}`);
        return true;
    } catch (e) {
        logError(e, 'Failed to kill tunnel');
        return false;
    }
}

// Start tunnel
function startTunnel(tunnel) {
    try {
        let sshCmd = 'ssh';

        // Extract SSH key from extra_args
        if (tunnel.extra_args && tunnel.extra_args.includes('-i ')) {
            const keyMatch = tunnel.extra_args.match(/-i\s+(\S+)/);
            if (keyMatch) {
                sshCmd = `ssh -i ${keyMatch[1]}`;
            }
        }

        const cmd = `sshuttle -r ${tunnel.user}@${tunnel.host} ${tunnel.subnets} --daemon --ssh-cmd="${sshCmd}"`;

        GLib.spawn_command_line_async(cmd);
        return true;
    } catch (e) {
        logError(e, 'Failed to start tunnel');
        return false;
    }
}

// Quick Settings Toggle
const SSHuttleToggle = GObject.registerClass(
class SSHuttleToggle extends QuickSettings.SystemIndicator {
    _init() {
        super._init();

        this._indicator = this._addIndicator();
        this._indicator.icon_name = 'network-vpn-symbolic';

        this._toggle = new QuickSettings.QuickToggle({
            title: 'SSHuttle VPN',
            iconName: 'network-vpn-symbolic',
            toggleMode: true,
        });

        this._toggle.connect('clicked', () => this._onToggleClicked());

        this._activeTunnel = null;
        this._tunnels = [];

        // Add tunnel items to menu
        this._updateMenu();

        // Check active tunnel on startup
        this._checkActiveTunnel();

        // Refresh every 3 seconds
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
            this._checkActiveTunnel();
            return GLib.SOURCE_CONTINUE;
        });
    }

    get quickSettingsItems() {
        return [this._toggle];
    }

    _updateMenu() {
        // Clear existing menu items
        this._toggle.menu.removeAll();

        // Load tunnels
        this._tunnels = loadTunnels();

        if (this._tunnels.length === 0) {
            const item = new PopupMenu.PopupMenuItem('No tunnels configured');
            item.sensitive = false;
            this._toggle.menu.addMenuItem(item);
            return;
        }

        // Add tunnel items
        this._tunnels.forEach(tunnel => {
            const item = new PopupMenu.PopupMenuItem(tunnel.name);
            item.connect('activate', () => this._connectTunnel(tunnel));
            this._toggle.menu.addMenuItem(item);
        });

        // Add separator and disconnect option
        this._toggle.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const disconnectItem = new PopupMenu.PopupMenuItem('Disconnect');
        disconnectItem.connect('activate', () => this._disconnectTunnel());
        this._toggle.menu.addMenuItem(disconnectItem);
    }

    _checkActiveTunnel() {
        const active = getActiveTunnel();

        if (active) {
            this._activeTunnel = active;
            this._toggle.checked = true;
            this._toggle.subtitle = active.destination;
            this._indicator.visible = true;
        } else {
            this._activeTunnel = null;
            this._toggle.checked = false;
            this._toggle.subtitle = 'Disconnected';
            this._indicator.visible = false;
        }
    }

    _onToggleClicked() {
        if (this._activeTunnel) {
            // Disconnect
            this._disconnectTunnel();
        } else {
            // Open menu to select tunnel
            this._toggle.menu.open();
        }
    }

    _connectTunnel(tunnel) {
        // Kill existing tunnel if any
        if (this._activeTunnel) {
            killTunnel(this._activeTunnel.pid);
        }

        // Start new tunnel
        if (startTunnel(tunnel)) {
            // Wait a bit for tunnel to start
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this._checkActiveTunnel();
                return GLib.SOURCE_REMOVE;
            });
        }

        this._toggle.menu.close();
    }

    _disconnectTunnel() {
        if (this._activeTunnel) {
            killTunnel(this._activeTunnel.pid);
            this._checkActiveTunnel();
        }
    }

    destroy() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        super.destroy();
    }
});

export default class SSHuttleToggleExtension extends Extension {
    enable() {
        this._indicator = new SSHuttleToggle();
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    disable() {
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
