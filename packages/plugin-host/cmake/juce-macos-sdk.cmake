# The host opens its plug-in editors in native windows and does not take
# snapshots. JUCE 7's snapshot implementation calls an API removed in SDK 15.
set(windowing "modules/juce_gui_basics/native/juce_Windowing_mac.mm")
file(READ "${windowing}" source)
set(marker "Image createSnapshotOfNativeWindow")
string(FIND "${source}" "static Image createNSWindowSnapshot (" start)
string(FIND "${source}" "${marker}" end)
if(start LESS 0 OR end LESS start)
  message(FATAL_ERROR "The pinned JUCE snapshot implementation changed")
endif()
string(SUBSTRING "${source}" 0 ${start} prefix)
string(SUBSTRING "${source}" ${end} -1 suffix)
file(WRITE "${windowing}" "${prefix}static Image createNSWindowSnapshot (NSWindow*) { return {}; }\n\n${suffix}")
