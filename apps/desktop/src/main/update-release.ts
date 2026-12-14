import type { DesktopRelease } from '../shared/update-state'

const REPOSITORY = 'Einsphoton/TheProgression'
const RELEASES = `https://github.com/${REPOSITORY}/releases`
export const LATEST_RELEASE = `https://api.github.com/repos/${REPOSITORY}/releases/latest`

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

interface ReleaseAsset {
  name: string
  state: string
  size: number
}

interface GitHubRelease {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  assets?: ReleaseAsset[]
}

export function updatePlatform(platform: string, arch: string): 'windows' | 'macos' | null {
  if (platform === 'win32' && arch === 'x64') return 'windows'
  if (platform === 'darwin' && arch === 'arm64') return 'macos'
  return null
}

export function selectUpdate(data: unknown, installed: string, platform: 'windows' | 'macos'): DesktopRelease | null {
  const release = data as GitHubRelease | null
  if (!release || typeof release.tag_name !== 'string') throw new Error('Invalid GitHub release data.')
  if (release.draft || release.prerelease) return null

  const tag = release.tag_name
  const version = tag.slice(1)
  const offered = tag.startsWith('v') && versionPattern.exec(version)
  const local = versionPattern.exec(installed.split(/[-+]/, 1)[0])
  if (!offered || !local) throw new Error('Invalid desktop version number.')

  const difference = [1, 2, 3].map((part) => BigInt(offered[part]) - BigInt(local[part])).find((part) => part !== 0n)
  const prerelease = installed.split('+', 1)[0].includes('-')
  if (difference === undefined ? !prerelease : difference < 0n) return null

  const installer = platform === 'windows'
    ? `TheProgression-${version}-windows-x64-setup.exe`
    : `TheProgression-${version}-macos-arm64.dmg`
  const hasAsset = (name: string): boolean =>
    Array.isArray(release.assets) && release.assets.some((asset) =>
      asset?.name === name && asset.state === 'uploaded' && asset.size > 0
    )
  if (!hasAsset(installer)) throw new Error('The installer for this device has not been published yet.')

  return {
    version,
    installer,
    downloadUrl: `${RELEASES}/download/${tag}/${installer}`,
    inApp: platform === 'windows' && hasAsset('latest.yml')
  }
}
