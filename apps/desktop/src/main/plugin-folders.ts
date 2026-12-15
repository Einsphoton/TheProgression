// The folders plugins are usually installed in. The VST host keeps only those that exist and, when
// none of them does, falls back to JUCE's own defaults — so the search worked on Linux already, but the
// list had the Windows paths, and the host then never received the places plugins really live in.
// The Linux entries are the ones JUCE looks in itself (juce_VST3PluginFormat.cpp:4041,
// juce_VSTPluginFormat.cpp:3645) and they are absolute: the host drops every path that is not.
import { homedir } from 'os'
import { posix } from 'path'
import { isWindows } from './platform'

export function pluginFolders(platform: string = process.platform, home: string = homedir()): string[] {
  if (isWindows(platform)) {
    return [
      'C:\\Program Files\\Common Files\\VST3',
      'C:\\Program Files\\VSTPlugins',
      'C:\\Program Files\\Steinberg\\VSTPlugins',
      'C:\\Program Files\\Common Files\\VST2',
      'C:\\Program Files\\Common Files\\Steinberg\\VST2',
      // 32-bit plugins (Windows puts them under "Program Files (x86)")
      'C:\\Program Files (x86)\\Common Files\\VST3',
      'C:\\Program Files (x86)\\VSTPlugins',
      'C:\\Program Files (x86)\\Steinberg\\VSTPlugins',
      'C:\\Program Files (x86)\\Common Files\\VST2',
      'C:\\Program Files (x86)\\Common Files\\Steinberg\\VST2'
    ]
  }
  if (platform === 'darwin') {
    const audioPlugins = 'Library/Audio/Plug-Ins'
    return [
      posix.join(home, audioPlugins, 'VST3'), `/${audioPlugins}/VST3`,
      posix.join(home, audioPlugins, 'Components'), `/${audioPlugins}/Components`
    ]
  }
  return [
    posix.join(home, '.vst3'), '/usr/lib/vst3', '/usr/local/lib/vst3',
    posix.join(home, '.vst'), '/usr/lib/vst', '/usr/local/lib/vst'
  ]
}
