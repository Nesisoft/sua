#!/usr/bin/env node
/**
 * Launch an Expo app pointed at *this machine's current LAN IP* — no hardcoded
 * address to update when the network changes.
 *
 * It detects the active LAN IPv4 (skipping loopback + virtual adapters like
 * WSL / Hyper-V / VirtualBox / VMware / Docker that a phone can't reach) and,
 * unless overridden, sets:
 *   - REACT_NATIVE_PACKAGER_HOSTNAME=<ip>   so the Expo Go QR/URL uses a
 *     reachable host (on Windows, Expo otherwise often advertises a virtual
 *     adapter — the #1 "won't connect" cause);
 *   - EXPO_PUBLIC_API_URL=http://<ip>:<apiPort>   so the app calls the API on
 *     the same host (apiPort defaults to 3000).
 * Then it runs `expo start`, passing through any extra CLI args (e.g.
 * `--port 8081`, `--tunnel`, `-c`).
 *
 * Overrides (env):
 *   SUA_LAN_IP    force the LAN IP (both packager host + API host)
 *   SUA_API_URL   force the full API base URL (e.g. emulator http://10.0.2.2:3000)
 *   SUA_API_PORT  API port when deriving the URL (default 3000)
 *   SUA_DRY_RUN=1 print the resolved config and exit (don't start Expo)
 * A shell-exported EXPO_PUBLIC_API_URL / REACT_NATIVE_PACKAGER_HOSTNAME is
 * always respected and never overwritten.
 */
import os from 'node:os';
import { spawn } from 'node:child_process';

const VIRTUAL_ADAPTER = /(vethernet|wsl|hyper-?v|virtualbox|vmware|docker|loopback|bluetooth|tailscale|zerotier|utun|tun\d)/i;

function detectLanIp() {
  const candidates = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (VIRTUAL_ADAPTER.test(name)) continue;
      candidates.push(addr.address);
    }
  }
  // Prefer typical private LAN ranges: 192.168.* > 10.* > 172.16–31.* > other.
  const rank = (ip) =>
    ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
  candidates.sort((a, b) => rank(a) - rank(b));
  return candidates[0] ?? null;
}

const apiPort = process.env.SUA_API_PORT || '3000';
const ip = process.env.SUA_LAN_IP || detectLanIp();
const env = { ...process.env };

if (ip && !env.REACT_NATIVE_PACKAGER_HOSTNAME) {
  env.REACT_NATIVE_PACKAGER_HOSTNAME = ip;
}
const apiUrl = process.env.SUA_API_URL || process.env.EXPO_PUBLIC_API_URL || (ip ? `http://${ip}:${apiPort}` : null);
if (apiUrl) {
  env.EXPO_PUBLIC_API_URL = apiUrl;
}

if (ip) {
  console.log(`\n[sua] LAN IP: ${ip}`);
  console.log(`[sua] API:    ${apiUrl ?? '(unset → falls back to localhost:3000)'}`);
  console.log(`[sua] Metro host advertised to Expo Go: ${env.REACT_NATIVE_PACKAGER_HOSTNAME}\n`);
} else {
  console.warn(
    '\n[sua] Could not detect a LAN IPv4 (only virtual/loopback adapters found).' +
      '\n[sua] Letting Expo auto-detect. Set SUA_LAN_IP=<your-ip> to force one, or use --tunnel.\n',
  );
}

const extraArgs = process.argv.slice(2);

if (process.env.SUA_DRY_RUN) {
  console.log(`[sua] dry run — would run: expo start ${extraArgs.join(' ')}`);
  process.exit(0);
}

const child = spawn('expo', ['start', ...extraArgs], { stdio: 'inherit', env, shell: true });
child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (err) => {
  console.error('[sua] failed to launch expo:', err.message);
  process.exit(1);
});
