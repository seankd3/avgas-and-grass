#!/usr/bin/env node
// Installs the native Omarchy desktop entry, CLI shim, and icon for Gravel & Gasoline.

import { chmodSync, copyFileSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const launcherDir = resolve(import.meta.dirname)
const launcherBin = join(launcherDir, 'gravel-and-gasoline')
const iconSrc = join(launcherDir, 'gravel-and-gasoline.svg')

chmodSync(launcherBin, 0o755)
chmodSync(join(launcherDir, 'serve.mjs'), 0o755)

const home = homedir()
const binDir = join(home, '.local', 'bin')
const appsDir = join(home, '.local', 'share', 'applications')
const iconDir = join(home, '.local', 'share', 'icons', 'hicolor', 'scalable', 'apps')

mkdirSync(binDir, { recursive: true })
mkdirSync(appsDir, { recursive: true })
mkdirSync(iconDir, { recursive: true })

const binLink = join(binDir, 'gravel-and-gasoline')
try { unlinkSync(binLink) } catch {}
symlinkSync(launcherBin, binLink)

const iconDest = join(iconDir, 'gravel-and-gasoline.svg')
copyFileSync(iconSrc, iconDest)

const desktopPath = join(appsDir, 'gravel-and-gasoline.desktop')
const desktopEntry = `[Desktop Entry]
Type=Application
Version=1.0
Name=Gravel & Gasoline
GenericName=Alaskan Bush Flight Simulator
Comment=Fly N72AK across an Alaskan valley — native NVIDIA WebGPU edition
Exec=${binLink}
Icon=gravel-and-gasoline
Terminal=false
Categories=Game;Simulation;
StartupNotify=true
StartupWMClass=gravel-and-gasoline
PrefersNonDefaultGPU=true
Actions=Workshop;Dev;

[Desktop Action Workshop]
Name=Vehicle Workshop
Exec=${binLink} --workshop

[Desktop Action Dev]
Name=Launch with Vite Dev Server
Exec=${binLink} --dev
`

writeFileSync(desktopPath, desktopEntry, 'utf8')
console.log(`Installed:\n  CLI:     ${binLink}\n  Desktop: ${desktopPath}\n  Icon:    ${iconDest}`)
