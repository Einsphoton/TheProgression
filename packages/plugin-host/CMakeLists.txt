# AMS Plugin Host: loads VST3, VST2 (with FST headers), and Audio Units on macOS over a local
# WebSocket (see docs/VST-PLAN.md). Built with JUCE 7 (GPL-3.0, like the app).
#
#   cmake -B build -DJUCE_DIR=/path/to/JUCE [-DAMS_FST_DIR=/path/to/FST] [-DAMS_BUILD_TEST_PLUGIN=ON]
#   cmake --build build --config Release
#
# VST2 hosting needs VST2 headers; the official SDK is no longer distributed, so the free FST headers are used
# (AMS_FST_DIR).
cmake_minimum_required(VERSION 3.22)
project(AMSPluginHost VERSION 0.50.0)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(MSVC)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

set(JUCE_DIR "" CACHE PATH "JUCE 7 source folder (empty: downloaded)")
set(AMS_FST_DIR "" CACHE PATH "FST folder (free VST2 headers); empty: no VST2")
# ASIO output (Windows) needs Steinberg's ASIO SDK (GPL-3 since 2025): the folder that holds common/iasiodrv.h.
# Without it the host still plays through the other Windows drivers (Windows Audio / WASAPI, DirectSound).
set(AMS_ASIO_SDK_DIR "" CACHE PATH "ASIO SDK folder (contains common/iasiodrv.h); empty: no ASIO")
option(AMS_BUILD_TEST_PLUGIN "Also build a small VST3 test effect (gain) for the end-to-end test" OFF)

if(JUCE_DIR)
  add_subdirectory(${JUCE_DIR} juce)
else()
  include(FetchContent)
  if(APPLE)
    set(juce_patch_script "${CMAKE_CURRENT_SOURCE_DIR}/cmake/juce-macos-sdk.cmake")
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${juce_patch_script}")
    # Changing the patch must invalidate FetchContent's patch stamp in existing build directories.
    file(SHA256 "${juce_patch_script}" juce_patch_checksum)
    set(juce_patch PATCH_COMMAND ${CMAKE_COMMAND} -DAMS_JUCE_PATCH_CHECKSUM=${juce_patch_checksum} -P "${juce_patch_script}")
  endif()
  FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 7.0.15-security
    GIT_SHALLOW TRUE
    ${juce_patch})
  FetchContent_MakeAvailable(JUCE)
endif()

juce_add_gui_app(AMSPluginHost
  PRODUCT_NAME "ams-plugin-host"
  COMPANY_NAME "AI Music Studio"
  BUNDLE_ID "com.aimusic.pluginhost")

target_sources(AMSPluginHost PRIVATE
  src/Main.cpp
  src/WebSocketServer.cpp
  src/PluginHost.cpp
  src/AudioOut.cpp)

set(AMS_VST2 0)
if(AMS_FST_DIR)
  # JUCE looks for <pluginterfaces/vst2.x/aeffect.h> and <aeffectx.h>: small headers that include FST
  set(_shim ${CMAKE_CURRENT_BINARY_DIR}/vst2shim)
  file(MAKE_DIRECTORY ${_shim}/pluginterfaces/vst2.x)
  # FST2VST: FST then uses the usual VST2 names (AEffect, VstEvents …), as its own aeffect.h does
  file(WRITE ${_shim}/pluginterfaces/vst2.x/aeffect.h "#pragma once\n#define FST2VST 1\n#include <fst.h>\n")
  file(WRITE ${_shim}/pluginterfaces/vst2.x/aeffectx.h "#pragma once\n#define FST2VST 1\n#include <fst.h>\n")
  file(GLOB_RECURSE _fsth ${AMS_FST_DIR}/fst.h)
  list(GET _fsth 0 _fst1)
  get_filename_component(_fstinc ${_fst1} DIRECTORY)
  # FST declares three arrays with no size (events[], speakers[], keyName[]); the real VST2 SDK has events[2],
  # speakers[8] and keyName[64]. JUCE sizes its buffers with sizeof(), so with FST as it is the speaker arrangement
  # buffer is 8 x 112 bytes too small and the host corrupts the heap right after effSetSpeakerArrangement (issue #332:
  # crash of every VST2 plugin). A patched copy of the FST folder is used.
  set(_fstcopy ${CMAKE_CURRENT_BINARY_DIR}/fstpatched)
  file(COPY ${_fstinc}/ DESTINATION ${_fstcopy})
  file(READ ${_fstcopy}/fst.h _fsttext)
  string(REGEX REPLACE "t_fstEvent[ ]*\\*[ ]*events\\[\\]" "t_fstEvent*events[2]" _fsttext "${_fsttext}")
  string(REGEX REPLACE "t_fstSpeakerProperties[ ]+speakers\\[\\]" "t_fstSpeakerProperties speakers[8]" _fsttext "${_fsttext}")
  string(REGEX REPLACE "char[ ]+keyName\\[\\]" "char keyName[64]" _fsttext "${_fsttext}")
  file(WRITE ${_fstcopy}/fst.h "${_fsttext}")
  set(_fstinc ${_fstcopy})
  target_include_directories(AMSPluginHost PRIVATE ${_shim} ${_fstinc})
  set(AMS_VST2 1)
  # diagnostic: prints how the FST structures compare with the real VST2 ABI (test/Vst2Abi.cpp)
  add_executable(AMSVst2Abi EXCLUDE_FROM_ALL test/Vst2Abi.cpp)
  target_include_directories(AMSVst2Abi PRIVATE ${_shim} ${_fstinc})
endif()

set(AMS_ASIO 0)
if(WIN32 AND AMS_ASIO_SDK_DIR AND EXISTS "${AMS_ASIO_SDK_DIR}/common/iasiodrv.h")
  set(AMS_ASIO 1)
  target_include_directories(AMSPluginHost PRIVATE "${AMS_ASIO_SDK_DIR}/common")
  message(STATUS "ASIO SDK: ${AMS_ASIO_SDK_DIR}")
endif()

target_compile_definitions(AMSPluginHost PRIVATE
  JUCE_ASIO=${AMS_ASIO}
  JUCE_PLUGINHOST_VST3=1
  JUCE_PLUGINHOST_VST=${AMS_VST2}
  JUCE_PLUGINHOST_AU=$<BOOL:${APPLE}>
  JUCE_PLUGINHOST_LADSPA=0
  JUCE_PLUGINHOST_LV2=0
  JUCE_WEB_BROWSER=0
  JUCE_USE_CURL=0
  JUCE_DISPLAY_SPLASH_SCREEN=0
  JUCE_APPLICATION_NAME_STRING="$<TARGET_PROPERTY:AMSPluginHost,JUCE_PRODUCT_NAME>"
  JUCE_APPLICATION_VERSION_STRING="$<TARGET_PROPERTY:AMSPluginHost,JUCE_VERSION>"
  AMS_HAS_VST2=${AMS_VST2})

target_link_libraries(AMSPluginHost PRIVATE
  juce::juce_audio_processors
  juce::juce_audio_utils
  juce::juce_gui_basics
  juce::juce_recommended_config_flags
  juce::juce_recommended_warning_flags)

if(AMS_BUILD_TEST_PLUGIN)
  juce_add_plugin(AMSTestGain
    PRODUCT_NAME "AMS Test Gain"
    COMPANY_NAME "AI Music Studio"
    PLUGIN_MANUFACTURER_CODE AiMs
    PLUGIN_CODE AtGn
    FORMATS VST3
    IS_SYNTH FALSE
    NEEDS_MIDI_INPUT FALSE)
  target_sources(AMSTestGain PRIVATE test/TestGain.cpp)
  target_compile_definitions(AMSTestGain PUBLIC JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0 JUCE_DISPLAY_SPLASH_SCREEN=0)
  target_link_libraries(AMSTestGain PRIVATE juce::juce_audio_utils juce::juce_recommended_config_flags)

  # a test instrument: plays a constant level while a note is held (checks MIDI to instruments)
  juce_add_plugin(AMSTestSynth
    PRODUCT_NAME "AMS Test Synth"
    COMPANY_NAME "AI Music Studio"
    PLUGIN_MANUFACTURER_CODE AiMs
    PLUGIN_CODE AtSy
    FORMATS VST3
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE)
  target_sources(AMSTestSynth PRIVATE test/TestSynth.cpp)
  target_compile_definitions(AMSTestSynth PUBLIC JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0 JUCE_DISPLAY_SPLASH_SCREEN=0)
  target_link_libraries(AMSTestSynth PRIVATE juce::juce_audio_utils juce::juce_recommended_config_flags)

  # a test MIDI effect: halves note velocities and adds a note on every beat while the song plays (MIDI chains, transport)
  juce_add_plugin(AMSTestArp
    PRODUCT_NAME "AMS Test Arp"
    COMPANY_NAME "AI Music Studio"
    PLUGIN_MANUFACTURER_CODE AiMs
    PLUGIN_CODE AtAr
    FORMATS VST3
    IS_SYNTH FALSE
    IS_MIDI_EFFECT TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT TRUE)
  target_sources(AMSTestArp PRIVATE test/TestArp.cpp)
  target_compile_definitions(AMSTestArp PUBLIC JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0 JUCE_DISPLAY_SPLASH_SCREEN=0)
  target_link_libraries(AMSTestArp PRIVATE juce::juce_audio_utils juce::juce_recommended_config_flags)
endif()

# Windows only: a test VST2 effect (VST 2.4 binary interface, no SDK) for test/e2e-vst2.mjs: the host's VST2 hosting
if(WIN32 AND AMS_VST2)
  add_library(AMSTestVst2 MODULE EXCLUDE_FROM_ALL test/TestVst2.cpp)
  set_target_properties(AMSTestVst2 PROPERTIES OUTPUT_NAME "AMS Test VST2" PREFIX "")
endif()
