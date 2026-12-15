const { spawnSync } = require('node:child_process')
const { existsSync, readFileSync } = require('node:fs')
const { basename, join } = require('node:path')
const { packageManager } = require('./package.json')

const desktopDir = join(__dirname, 'apps', 'desktop')
const isWindows = process.platform === 'win32'

function run(command, args, { cwd = __dirname, stdio = 'inherit' } = {}) {
  const options = { cwd, stdio, encoding: 'utf8' }

  // Windows installs the npm and pnpm launchers as .cmd files.
  // All shell arguments here come from the launcher or the checked-in package.json.
  if (isWindows) {
    return spawnSync([command, ...args].join(' '), { ...options, shell: true })
  }

  return spawnSync(command, args, options)
}

function runOrExit(command, args, options) {
  const result = run(command, args, options)

  if (result.error) {
    console.error(`[dev] Could not run ${command}: ${result.error.message}`)
  }
  if (result.signal === 'SIGINT') process.exit(130)
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function hasCurrentDependencies() {
  try {
    const lockfile = readFileSync(join(__dirname, 'pnpm-lock.yaml'), 'utf8').replace(/\r\n/g, '\n')
    const installedLockfile = readFileSync(join(__dirname, 'node_modules', '.pnpm', 'lock.yaml'), 'utf8').replace(/\r\n/g, '\n')
    if (lockfile !== installedLockfile) return false

    require.resolve('electron-vite')
    const electron = require('electron')
    const executable = isWindows ? 'electron.exe' : 'electron'
    return basename(electron).toLowerCase() === executable && existsSync(electron)
  } catch {
    return false
  }
}

if (!hasCurrentDependencies()) {
  console.log('[dev] Installing workspace dependencies...')
  const install = ['install', '--frozen-lockfile', '--prefer-offline']
  const version = run('pnpm', ['--version'], { stdio: 'pipe' })

  if (version.status === 0 && `pnpm@${version.stdout.trim()}` === packageManager) {
    runOrExit('pnpm', install)
  } else {
    runOrExit('npm', ['exec', '--yes', '--prefer-offline', `--package=${packageManager}`, '--', 'pnpm', ...install])
  }
}

console.log('[dev] Starting The Progression in development mode...')
runOrExit('npm', ['run', 'dev', '--', '--watch', '--sourcemap'], { cwd: desktopDir })
