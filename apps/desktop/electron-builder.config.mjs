// Installers for Live SID, unsigned: `pnpm --filter @live-sid/desktop package [--x64 | --arm64]`. The
// code is already bundled into `bundle/` (scripts/bundle.mjs); this packs it with Electron and the
// one native module the bundle leaves out. Each installer is built on its own OS (see
// .github/workflows/installers.yml).

/** @type {import('electron-builder').Configuration} */
export default {
  appId: 'app.livesid.desktop',
  productName: 'Live SID',
  executableName: 'live-sid',
  artifactName: 'Live-SID-${version}-${os}-${arch}.${ext}',
  directories: { output: 'release' },
  publish: null,

  // Every exclusion lives here, not in a platform's `files`: electron-builder adds `**/*` to a set made
  // only of exclusions, and the whole package folder would ship.
  files: [
    'bundle/**',
    'package.json',
    // The binding builds from source only where no prebuild matches; none of that is shipped.
    '!**/node_modules/@julusian/midi/{src-cpp,vendor}/**',
    '!**/node_modules/@julusian/midi/binding.gyp',
    '!**/node_modules/node-addon-api/**',
    // The prebuilt binding for the target alone. `${platform}` is the host's, which is the target's:
    // every installer is built on its own OS.
    '!**/node_modules/@julusian/midi/prebuilds/!(midi-${platform}-${arch})/**',
  ],
  // The packaged name is what names the Windows install folder and the Linux package. The workspace
  // name, `@live-sid/desktop`, would make both `@live-siddesktop`.
  extraMetadata: { name: 'live-sid', main: 'bundle/main.js' },

  // N-API prebuilds already cover every target, so nothing is rebuilt against Electron.
  npmRebuild: false,
  // A native module loads from disk, not from inside the archive.
  asarUnpack: ['**/*.node', '**/node_modules/@julusian/midi/**'],

  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    // The UI loads from `app://`; no page is ever loaded from `file://`.
    grantFileProtocolExtraPrivileges: false,
  },

  win: {
    icon: 'build/icon.ico',
    target: [{ target: 'nsis', arch: ['x64'] }],
  },

  mac: {
    icon: 'build/icon.icns',
    category: 'public.app-category.music',
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    // An ad-hoc signature, which Apple Silicon requires to run an app at all. The hardened runtime
    // would refuse the native module's library without an entitlement, and there is no notarization.
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
  },

  linux: {
    icon: 'build/icon.png',
    category: 'AudioVideo',
    maintainer: 'MetalHexx <metalhexx@users.noreply.github.com>',
    target: [{ target: 'deb', arch: ['x64', 'arm64'] }],
  },

  deb: {
    // Replaces electron-builder's default list, so that list is repeated here. ALSA is what the MIDI
    // binding links against; Ubuntu 24.04 renamed its package.
    depends: [
      'libgtk-3-0',
      'libnotify4',
      'libnss3',
      'libxss1',
      'libxtst6',
      'xdg-utils',
      'libatspi2.0-0',
      'libuuid1',
      'libsecret-1-0',
      'libasound2 | libasound2t64',
    ],
  },
};
