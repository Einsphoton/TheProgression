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

# Obtain the class IDs and subcategories from the WaveShell factory. Repeatedly creating
# and disposing components can block the whole scan (observed with Scheps Omni Channel).
set(vst3 "modules/juce_audio_processors/format_types/juce_VST3PluginFormat.cpp")
file(READ "${vst3}" source)
string(FIND "${source}" "// WaveShell metadata scan" patched)
if(patched LESS 0)
  set(original [=[            PluginDescription desc;

            {
                VSTComSmartPtr<Vst::IComponent> component;]=])
  set(replacement [=[            PluginDescription desc;

            // WaveShell metadata scan: JUCE matches the class ID when loading an individual insert.
            if (file.getFileName().startsWithIgnoreCase ("WaveShell"))
            {
                createPluginDescription (desc, file, companyName, name, info, info2.get(), infoW.get(), 0, 0);
            }
            else
            {
                VSTComSmartPtr<Vst::IComponent> component;]=])
  string(FIND "${source}" "${original}" start)
  if(start LESS 0)
    message(FATAL_ERROR "The pinned JUCE VST3 scanner changed")
  endif()
  string(REPLACE "${original}" "${replacement}" source "${source}")
  file(WRITE "${vst3}" "${source}")
endif()

# JUCE normally instantiates each AU to read its description. The macOS registry has
# the identifiers and display metadata already, so instantiate only at insert time.
set(au "modules/juce_audio_processors/format_types/juce_AudioUnitPluginFormat.mm")
file(READ "${au}" source)
string(FIND "${source}" "// Audio Unit registry scan" patched)
if(patched LESS 0)
  set(original [=[    PluginDescription desc;
    desc.fileOrIdentifier = fileOrIdentifier;
    desc.uniqueId = desc.deprecatedUid = 0;]=])
  set(replacement [=[    PluginDescription desc;
    desc.fileOrIdentifier = fileOrIdentifier;
    desc.uniqueId = desc.deprecatedUid = 0;

    // Audio Unit registry scan: use the same ID that fillInPluginDescription produces.
    AudioComponentDescription component {};
    if (AudioUnitFormatHelpers::getComponentDescFromIdentifier (fileOrIdentifier, component,
                                                               desc.name, desc.version, desc.manufacturerName))
    {
        desc.descriptiveName = desc.name;
        desc.pluginFormatName = getName();
        desc.category = AudioUnitFormatHelpers::getCategory (component.componentType);
        desc.uniqueId = desc.deprecatedUid = (int) (component.componentType ^ component.componentSubType ^ component.componentManufacturer);
        desc.isInstrument = component.componentType == kAudioUnitType_MusicDevice;
        desc.lastInfoUpdateTime = Time::getCurrentTime();
        results.add (new PluginDescription (desc));
        return;
    }]=])
  string(FIND "${source}" "${original}" start)
  if(start LESS 0)
    message(FATAL_ERROR "The pinned JUCE Audio Unit scanner changed")
  endif()
  string(REPLACE "${original}" "${replacement}" source "${source}")
  file(WRITE "${au}" "${source}")
endif()
