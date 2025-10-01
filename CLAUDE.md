# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a GNOME Shell extension that adds Quick Settings panel integration for managing sshuttle VPN tunnels. Written in JavaScript using GJS (GNOME JavaScript bindings), targeting GNOME Shell 45 and 46.

## Architecture

- **Single-file extension**: `extension.js` contains all functionality
- **SSHuttleToggleExtension**: Main extension class that handles enable/disable lifecycle
- **SSHuttleToggle**: GObject-based SystemIndicator that provides the Quick Settings UI
- **Configuration**: Reads tunnel definitions from `~/.config/sshuttle-selector/config.yaml`
- **Process Management**: Uses GLib spawn commands to start/stop sshuttle daemon processes

### Key Components

- **YAML Parser** (`parseYAML`): Simple custom parser for tunnel configuration (supports name, host, user, subnets, extra_args fields)
- **Tunnel Detection** (`getActiveTunnel`): Scans `ps aux` output to find running sshuttle processes
- **Auto-refresh**: 3-second polling interval to update tunnel status
- **Single-tunnel enforcement**: Automatically kills existing tunnel when starting a new one

### Configuration Format

The extension expects `~/.config/sshuttle-selector/config.yaml` with structure:
```yaml
tunnels:
    - name: Tunnel Name
      host: hostname.example.com
      user: username
      subnets: 10.0.0.0/16
      extra_args: -i /path/to/ssh-key.pem
```

The `extra_args` field is parsed for SSH key (`-i` flag) to pass to sshuttle's `--ssh-cmd` option.

## Development

**Testing the extension:**
```bash
# Install to local extensions directory
mkdir -p ~/.local/share/gnome-shell/extensions/sshuttle-toggle@gigli.com.br/
cp extension.js metadata.json stylesheet.css ~/.local/share/gnome-shell/extensions/sshuttle-toggle@gigli.com.br/

# Restart GNOME Shell (X11)
Alt+F2, type 'r', press Enter

# Or restart GNOME Shell (Wayland)
# Log out and log back in

# View logs
journalctl -f -o cat /usr/bin/gnome-shell
```

**Requirements:**
- sshuttle must be installed and available in PATH
- Tunnels must be configured in `~/.config/sshuttle-selector/config.yaml`

## Important Notes

- Extension uses `--daemon` flag for sshuttle to run tunnels in background
- Tunnel status checking relies on parsing `ps aux` output
- Quick Settings integration differs between GNOME Shell 45 and 46 (currently WIP for 46+)
- The extension doesn't validate SSH connectivity before attempting tunnel start
