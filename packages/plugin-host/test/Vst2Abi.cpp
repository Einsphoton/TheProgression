// Prints the sizes and offsets of the VST2 structures as the FST headers define them and what the real VST 2.4 ABI
// has (64-bit). A line that says MISMATCH means the FST header differs from what VST2 plugins expect: the host would
// then pass wrong memory to every VST2 plugin (crash when opening the editor, dirty audio). Diagnostic only.
#include <aeffectx.h>
#include <cstddef>
#include <cstdio>

static int bad = 0;
static void check (const char* what, size_t have, size_t want)
{
    const bool ok = have == want;
    if (!ok) ++bad;
    std::printf ("%-40s have %3zu  want %3zu  %s\n", what, have, want, ok ? "ok" : "MISMATCH");
}

int main()
{
    std::printf ("pointer size %zu\n", sizeof (void*));
    if (sizeof (void*) != 8) { std::printf ("32-bit: not checked\n"); return 0; }
#define OFF(T, m, w) check ("offsetof(" #T "," #m ")", offsetof (T, m), w)
    check ("sizeof(AEffect)", sizeof (AEffect), 192);
    OFF (AEffect, dispatcher, 8);
    OFF (AEffect, numPrograms, 40);
    OFF (AEffect, numInputs, 48);
    OFF (AEffect, flags, 56);
    OFF (AEffect, initialDelay, 80);
    OFF (AEffect, object, 96);
    OFF (AEffect, uniqueID, 112);
    OFF (AEffect, processReplacing, 120);
    check ("sizeof(ERect)", sizeof (ERect), 8);
    check ("sizeof(VstEvent)", sizeof (VstEvent), 32);
    check ("sizeof(VstMidiEvent)", sizeof (VstMidiEvent), 32);
    check ("sizeof(VstEvents)", sizeof (VstEvents), 32);
    OFF (VstEvents, events, 16);
    check ("sizeof(VstTimeInfo)", sizeof (VstTimeInfo), 88);
    OFF (VstTimeInfo, timeSigNumerator, 64);
    OFF (VstTimeInfo, flags, 84);
    std::printf (bad ? "RESULT: %d MISMATCH\n" : "RESULT: all ok (%d)\n", bad);
    return 0;
}
