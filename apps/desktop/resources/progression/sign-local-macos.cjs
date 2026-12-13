const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

module.exports = function signLocalMacOS(context) {
  if (context.electronPlatformName !== 'darwin') return

  // Seal the renamed Electron bundle for Apple silicon. A Developer ID, if used by
  // electron-builder afterward, can replace this ad-hoc signature.
  const app = join(context.appOutDir, 'The Progression.app')
  execFileSync('xattr', ['-cr', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--deep', '--sign', '-',
    '--preserve-metadata=entitlements,flags,runtime', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
